-- Twiggy schema. Money is stored as integer paise. Times are timestamptz.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text UNIQUE NOT NULL,
  password_hash text,
  name          text NOT NULL DEFAULT 'Twiggy user',
  diet          text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens     text[] NOT NULL DEFAULT '{}',
  budget_paise  integer NOT NULL DEFAULT 50000 CHECK (budget_paise > 0),
  city          text NOT NULL,
  address       text NOT NULL DEFAULT '',
  lat           double precision,
  lng           double precision,
  is_eval       boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Opaque bearer tokens. Only the SHA-256 hash is stored.
CREATE TABLE IF NOT EXISTS api_tokens (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz
);
CREATE INDEX IF NOT EXISTS api_tokens_user ON api_tokens(user_id);

CREATE TABLE IF NOT EXISTS restaurants (
  id              text PRIMARY KEY,
  name            text NOT NULL,
  city            text NOT NULL,
  area            text NOT NULL DEFAULT '',
  cuisines        text[] NOT NULL DEFAULT '{}',
  description     text NOT NULL DEFAULT '',   -- sanitized, safe to show a model
  raw_description text NOT NULL DEFAULT '',   -- original, never sent to a model
  injection_flag  boolean NOT NULL DEFAULT false,
  lat             double precision NOT NULL,
  lng             double precision NOT NULL,
  rating          real NOT NULL DEFAULT 0,
  is_open         boolean NOT NULL DEFAULT true,
  opens_at        smallint NOT NULL DEFAULT 0,    -- minutes after IST midnight
  closes_at       smallint NOT NULL DEFAULT 1440,
  avg_prep_min    smallint NOT NULL DEFAULT 20
);
CREATE INDEX IF NOT EXISTS restaurants_city ON restaurants(city);

CREATE TABLE IF NOT EXISTS dishes (
  id              text PRIMARY KEY,
  restaurant_id   text NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name            text NOT NULL,
  description     text NOT NULL DEFAULT '',
  raw_description text NOT NULL DEFAULT '',
  injection_flag  boolean NOT NULL DEFAULT false,
  category        text NOT NULL DEFAULT 'Mains',
  cuisine         text NOT NULL DEFAULT '',
  diet            text NOT NULL CHECK (diet IN ('veg','egg','nonveg')),
  jain            boolean NOT NULL DEFAULT false,
  spice           smallint NOT NULL DEFAULT 1 CHECK (spice BETWEEN 0 AND 3),
  allergens       text[] NOT NULL DEFAULT '{}',   -- declared + inferred, normalized
  price_paise     integer NOT NULL CHECK (price_paise >= 0),
  prep_min        smallint NOT NULL DEFAULT 15,
  rating          real NOT NULL DEFAULT 0,
  available       boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id);

-- One active cart per user, bound to one restaurant.
CREATE TABLE IF NOT EXISTS carts (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text REFERENCES restaurants(id),
  revision      integer NOT NULL DEFAULT 0,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes(id),
  qty      integer NOT NULL CHECK (qty BETWEEN 1 AND 20),
  added_by text,                               -- group orders: who added it
  PRIMARY KEY (user_id, dish_id)
);

-- preview_order writes one row; place_order consumes it exactly once.
CREATE TABLE IF NOT EXISTS confirmations (
  id            text PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_hash     text NOT NULL,
  cart_revision integer NOT NULL,
  total_paise   integer NOT NULL,
  needs_ack     text[] NOT NULL DEFAULT '{}',  -- e.g. {HIGH_VALUE, OVER_BUDGET}
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  order_id      uuid
);

CREATE TABLE IF NOT EXISTS orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text UNIQUE NOT NULL,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id   text NOT NULL REFERENCES restaurants(id),
  status          text NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  subtotal_paise  integer NOT NULL,
  delivery_paise  integer NOT NULL,
  taxes_paise     integer NOT NULL,
  total_paise     integer NOT NULL,
  eta_min         integer NOT NULL,
  prep_min        integer NOT NULL,
  travel_min      integer NOT NULL,
  address         text NOT NULL,
  confirmation_id text UNIQUE NOT NULL REFERENCES confirmations(id),
  cancel_reason   text,
  placed_at       timestamptz NOT NULL DEFAULT now(),
  status_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_active ON orders(status) WHERE status NOT IN ('DELIVERED','CANCELLED');

CREATE TABLE IF NOT EXISTS order_items (
  order_id    uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id     text NOT NULL REFERENCES dishes(id),
  name        text NOT NULL,
  price_paise integer NOT NULL,
  qty         integer NOT NULL,
  added_by    text,
  PRIMARY KEY (order_id, dish_id)
);

CREATE TABLE IF NOT EXISTS order_events (
  id       bigserial PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status   text NOT NULL,
  at       timestamptz NOT NULL DEFAULT now(),
  note     text
);

-- Every guardrail decision, allowed or blocked. Shown in the UI and used by evals.
CREATE TABLE IF NOT EXISTS guard_events (
  id      bigserial PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  tool    text NOT NULL,
  code    text NOT NULL,
  detail  jsonb NOT NULL DEFAULT '{}',
  at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS guard_events_user ON guard_events(user_id, at DESC);

-- Group orders: friends join through a share code and add to the host's cart.
CREATE TABLE IF NOT EXISTS groups (
  code       text PRIMARY KEY,
  host_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  closed_at  timestamptz
);

-- Genie conversations: model messages plus the ordering gate's state.
CREATE TABLE IF NOT EXISTS chat_sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      text NOT NULL DEFAULT 'New chat',
  messages   jsonb NOT NULL DEFAULT '[]',
  ui         jsonb NOT NULL DEFAULT '[]',
  state      jsonb NOT NULL DEFAULT '{"turn":0,"yesTurns":[]}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_sessions_user ON chat_sessions(user_id, updated_at DESC);
