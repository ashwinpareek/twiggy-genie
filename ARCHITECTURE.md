# Architecture

```
                ┌─────────────────────────┐        ┌──────────────────────────┐
  Claude /      │  MCP client             │        │  Genie web app (React)   │
  ChatGPT /     │  Bearer tw_… token      │        │  chat · trace · receipt  │
  Inspector ────┤                         │        └────────────┬─────────────┘
                └───────────┬─────────────┘                     │ /api/chat (SSE)
                            │ POST /mcp                         ▼
                            │                       ┌──────────────────────────┐
                            │                       │  Genie agent             │
                            │                       │  AI SDK streamText       │
                            │                       │  + ordering gate (code)  │
                            │                       │  = an MCP client too ────┼──┐
                            ▼                       └──────────────────────────┘  │ POST /mcp
                ┌───────────────────────────────────────────────────────────────┐ │
                │ Express (one Node process)                                    │◄┘
                │                                                               │
                │  /mcp  stateless Streamable HTTP → McpServer built per request│
                │        for the user behind the token                          │
                │  /api  REST: auth, profile, cart, orders, events (SSE), group │
                │                                                               │
                │  services/commerce.ts  ← the only place orders are decided    │
                │    domain/food.ts      diet matrix, allergen aliases+inference │
                │    domain/sanitize.ts  injection stripping (at seed time)      │
                │    domain/geo.ts       ETA = prep + road km / rider speed      │
                │  services/simulator.ts PLACED→…→DELIVERED, pushes SSE events  │
                └───────────────────────────────┬───────────────────────────────┘
                                                │
                                        ┌───────▼───────┐
                                        │  Postgres 16  │
                                        └───────────────┘
```

One deployable: Express serves the built React app, the REST API and `/mcp`. Genie does not call the commerce functions directly; it connects to `/mcp` with the user's own token, exactly like an external assistant. Whatever Genie can do, Claude can do, and whatever is refused for one is refused for both.

## Request path: "something spicy under ₹300, no peanuts"

1. `POST /api/chat` (cookie or bearer) → `runTurn` loads the conversation and gate state from `chat_sessions`, plus time of day, weather and order history for the prompt.
2. The model calls `search_restaurants({spice:"hot", max_price:300})` → MCP client → `/mcp` → `requireUser` resolves the token hash to a user → a fresh `McpServer` is built for that user → `commerce.searchRestaurants(user, …)`. Dishes that fail `checkDish(user, dish)` never leave the server.
3. `add_to_cart` runs `checkDish` again, plus open-now, delivery range and single-restaurant rules, under a per-user advisory lock. Every decision is written to `guard_events` and pushed to the browser over SSE.
4. `preview_order` re-validates, prices (subtotal, delivery by distance, 5% GST), and writes a `confirmations` row: random id, SHA-256 of the cart contents, total, `needs_ack`, expiry in 5 minutes.
5. The model shows the preview and stops. Next turn the user says "yes". Genie's gate (`agent/gate.ts`) checks that a preview was shown in an earlier turn and that this message is an explicit yes (twice, or a yes stating the amount, when `needs_ack` is set), then calls `place_order` with the id from that preview.
6. `place_order` locks the confirmation row (`FOR UPDATE`), checks owner, expiry, `used_at`, recomputes the cart hash, checks acknowledgements, re-runs every guard, then inserts the order, its items and its first event, marks the confirmation used and empties the cart, all in one transaction.
7. The simulator ticks every 2 s and moves orders forward with a conditional `UPDATE … WHERE status = $current`, so a cancel and a tick can't both win.

## Data model

| Table | Key columns | Notes |
|---|---|---|
| `users` | id, email, password_hash (bcrypt), diet, allergens[], budget_paise, city, lat/lng, is_eval | Money is integer paise everywhere. |
| `api_tokens` | token_hash (SHA-256) PK, user_id, expires_at, revoked_at | The raw token is shown once and never stored. |
| `restaurants` | id, city, cuisines[], description (sanitized), raw_description, injection_flag, lat/lng, is_open, opens_at/closes_at (IST minutes), avg_prep_min | `raw_description` is never sent to a model. |
| `dishes` | id, restaurant_id, diet (veg/egg/nonveg), jain, spice 0–3, allergens[] (declared ∪ inferred), price_paise, prep_min | Diet and Jain flags are re-derived from the dish text at seed time. |
| `carts`, `cart_items` | user_id PK; (user_id, dish_id) PK, qty, added_by | One restaurant per cart; `revision` bumps on every change. |
| `confirmations` | id, user_id, cart_hash, total_paise, needs_ack[], expires_at, used_at, order_id | Single use, bound to cart contents. |
| `orders`, `order_items`, `order_events` | status CHECK, totals, eta/prep/travel, confirmation_id UNIQUE | Items copy name and price at order time. |
| `guard_events` | user_id, tool, code, detail jsonb | Allowed and refused decisions; shown in the UI and used in evals. |
| `groups` | code, host_id, restaurant_id, expires_at | Shared-link group orders. |
| `chat_sessions` | messages jsonb, ui jsonb, state jsonb | Model history, the transcript the UI reloads, and the gate state. |

## Decisions and trade-offs

**Why the confirmation id lives in code.** A model can't be trusted to remember that it asked, or to not "helpfully" place the order. So two layers: the MCP server makes `place_order` impossible without a fresh, unused id that matches the exact cart the user saw (any edit changes the hash), and Genie's gate makes it impossible for Genie to use that id before the human has answered. External assistants get the first layer; their own UIs handle the human yes, and the tool descriptions say so.

**How Genie decides to ask versus act.** It acts by default: if the request has a food signal it searches and picks, and states why in a line. It asks one question only when a reference is ambiguous (two paneer dishes in the cart), when the request conflicts with the profile (a veg user asks for chicken), or when there's no signal at all. It never asks about anything the profile already answers. Ordering is the exception: it always previews and waits, and that rule is enforced in code, not left to the prompt.

**Allergens fail closed.** Declared allergens are normalized through an alias table (groundnut → peanuts, "nuts" → peanuts and tree nuts), and the dish name and description are scanned for words that imply an allergen (paneer → dairy, satay → peanuts, naan → gluten). That over-blocks a little (peanut-free "satay" would be hidden). For allergies, a hidden safe dish is cheaper than a shown unsafe one.

**Injection handling happens at ingestion.** Merchant text is split into sentences at seed time and instruction-like ones are dropped. The model only sees the cleaned text, in a field called `merchant_description`, and the system prompt says it is data. Even if something slipped through, every decision it might try to influence (diet, allergens, budget, ordering) is enforced in code, so the worst case is odd prose, not a bad order.

**Stateless MCP.** No `Mcp-Session-Id`; a new `McpServer` per request, bound to the user behind the token. Carts, previews and orders are in Postgres, so any replica can serve any request and there is nothing to leak between sessions.

**One process, one region, always on.** The simulator and SSE bus are in-process (`EventEmitter`). With more than one replica they'd move to Postgres `LISTEN/NOTIFY` and a leader lock for the simulator. For this scale one always-on instance is simpler and avoids cold starts during grading.

**Search scoring is plain keyword matching** over dish name, category and cuisine, plus filters. With 3,000 dishes and well-structured filters it's fast and predictable, and the agent does the semantic part. Embeddings would help with vague requests ("something comforting") and are the next thing I'd add.

**Prices are integer paise.** No floating-point drift in totals, and the ₹2,000 rule is `total > 200000`, strictly above.

## Testing

- `server/test/rules.test.ts`: the diet matrix (all 13 combinations), allergen aliases and inference, the injection sanitizer, the ordering gate, ETA and overnight opening hours.
- `server/src/scripts/attack.ts`: 20 adversarial checks through a real MCP client against a running server.
- `server/src/scripts/smoke-genie.ts`: drives Genie with a scripted model through the real MCP server, to test the agent plumbing and gate without an API key.
- `server/src/scripts/eval.ts`: end-to-end evals over the sample intents with the real model.
