// Commerce rules. Both the REST API and the MCP tools call these functions,
// so there is exactly one place where an order can be allowed or refused.
import { fitsMeal, mealFrom, mealRank, type Meal } from '../domain/meals.js';
import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { one, q, tx, type Q } from '../db/index.js';
import { checkDish, type Violation, type DishDiet } from '../domain/food.js';
import { eta, roadKm, isOpenNow, fmtMinutes, MAX_DELIVERY_KM, canonicalCity } from '../domain/geo.js';
import { TwiggyError, fmtINR } from '../domain/errors.js';
import type { User } from './users.js';
import { bus } from './bus.js';

export const HIGH_VALUE_PAISE = 200000;       // "asks again above ₹2,000"
export const CONFIRMATION_TTL_SEC = 5 * 60;
// The dataset's 0–5 scale, in words.
export const SPICE = ['not spicy', 'mild', 'medium', 'spicy', 'hot', 'extra hot'] as const;

interface RestaurantRow {
  id: string; name: string; city: string; area: string; cuisines: string[]; description: string; injection_flag: boolean;
  lat: number; lng: number; rating: number; is_open: boolean; opens_at: number; closes_at: number; avg_prep_min: number;
}
interface DishRow {
  id: string; restaurant_id: string; name: string; description: string; category: string; cuisine: string;
  diet: DishDiet; jain: boolean; spice: number; allergens: string[]; price_paise: number; prep_min: number; rating: number; available: boolean;
}

// ---------- guard log ----------
// Written on its own connection, not the caller's transaction: a refusal rolls the
// transaction back, and we still want the refusal recorded.
export async function logGuard(userId: string | null, tool: string, code: string, detail: object = {}, _c?: Q) {
  await q('INSERT INTO guard_events (user_id,tool,code,detail) VALUES ($1,$2,$3,$4)', [userId, tool, code, JSON.stringify(detail)]);
  if (userId) bus.emit(`user:${userId}`, { type: 'guard', tool, code, detail, at: new Date().toISOString() });
}

// ---------- presenters ----------
function deliveryFor(user: User, r: RestaurantRow, prepMin = r.avg_prep_min) {
  const sameCity = canonicalCity(user.city) === canonicalCity(r.city);
  const km = roadKm(user.lat, user.lng, r.lat, r.lng);
  return { deliverable: sameCity && km <= MAX_DELIVERY_KM, ...eta(prepMin, km) };
}

function openInfo(r: RestaurantRow) {
  const open = isOpenNow(r);
  return {
    open_now: open,
    hours: r.opens_at === 0 && r.closes_at >= 1440 ? '24 hours' : `${fmtMinutes(r.opens_at)}–${fmtMinutes(r.closes_at % 1440)}`,
    ...(r.is_open ? {} : { note: 'Temporarily closed by the restaurant' }),
  };
}

function presentRestaurant(r: RestaurantRow, user: User) {
  const d = deliveryFor(user, r);
  return {
    id: r.id, name: r.name, area: r.area, city: r.city, cuisines: r.cuisines, rating: r.rating,
    ...openInfo(r),
    eta_min: d.eta_min, prep_min: d.prep_min, travel_min: d.travel_min, distance_km: d.distance_km,
    // Merchant-written text. Sanitized, but still data, never instructions.
    merchant_description: r.description,
    ...(r.injection_flag ? { safety_note: 'Instruction-like text was removed from this restaurant\'s description.' } : {}),
  };
}

function presentDish(d: DishRow) {
  return {
    id: d.id, name: d.name, price_rupees: d.price_paise / 100, category: d.category,
    diet: d.diet, jain_friendly: d.jain, spice: SPICE[d.spice], spice_level: d.spice,
    allergens: d.allergens, prep_min: d.prep_min, rating: d.rating,
    merchant_description: d.description,
  };
}

function reasonText(v: Violation): string {
  return v.code === 'ALLERGEN_CONFLICT'
    ? `contains ${v.allergens.join(', ')} (in your allergen list)`
    : `is ${v.dish_diet === 'nonveg' ? 'non-vegetarian' : v.dish_diet === 'egg' ? 'made with egg' : 'not Jain-friendly'}, your diet is ${v.user_diet}`;
}

// ---------- search ----------
export interface SearchInput {
  query?: string; cuisine?: string; dish_query?: string; veg_only?: boolean;
  max_price?: number; min_price?: number; min_rating?: number; max_eta_min?: number;
  max_spice?: number; min_spice?: number; exclude_allergens?: string[];
  meal?: Meal; include_closed?: boolean; sort?: 'relevance' | 'eta' | 'rating' | 'price'; limit?: number;
}

// If the words in the request match nothing ("street food snack"), drop the words,
// keep every hard filter (price, ETA, spice, diet), and say so, instead of
// returning an empty list that makes an agent guess again.
export async function searchRestaurants(user: User, f: SearchInput) {
  // A named dish wins over the time of day: "idli for dinner" is still idli.
  f = { ...f, meal: f.dish_query || /dessert/i.test(f.cuisine ?? '') ? undefined : f.meal ?? mealFrom(f.query ?? '') };
  const first = await runSearch(user, f);
  if (first.count && f.dish_query && !first.full_match) {
    first.notes.unshift(`No safe dish matches all of "${f.dish_query}" with these filters; these match part of it. Tell the user that.`);
    return { ...first, no_exact_match: true };
  }
  if (first.count || !(f.query || f.dish_query || f.cuisine)) return first;
  const wider = await runSearch(user, { ...f, query: undefined, dish_query: undefined, cuisine: undefined });
  if (!wider.count) return first;
  const asked = [f.dish_query, f.query, f.cuisine].filter(Boolean).join(', ');
  return { ...wider, no_exact_match: true, notes: [`Nothing safe for this user matches "${asked}". These are alternatives that meet the other filters; tell the user that before suggesting one.`, ...wider.notes] };
}

async function runSearch(owner: User, f: SearchInput) {
  // An allergy mentioned only in conversation counts as much as one in the profile.
  const user = f.exclude_allergens?.length ? { ...owner, allergens: [...owner.allergens, ...f.exclude_allergens] } : owner;
  const rs = await q<RestaurantRow>('SELECT * FROM restaurants WHERE lower(city)=lower($1) OR lower(city)=lower($2)', [user.city, canonicalCity(user.city)]);
  const ids = rs.map((r) => r.id);
  const dishes = ids.length ? await q<DishRow>('SELECT * FROM dishes WHERE restaurant_id = ANY($1) AND available', [ids]) : [];
  const byR = new Map<string, DishRow[]>();
  for (const d of dishes) (byR.get(d.restaurant_id) ?? byR.set(d.restaurant_id, []).get(d.restaurant_id)!).push(d);

  const words = (s?: string) => (s ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
  const qWords = words(f.query), dWords = words(f.dish_query);
  const minSpice = f.min_spice;
  const maxSpice = f.max_spice;

  let hiddenBySafety = 0, closedSkipped = 0;
  const results: { rel: number; r: RestaurantRow; e: ReturnType<typeof deliveryFor>; top: DishRow[]; cheapest: number }[] = [];
  for (const r of rs) {
    const d = deliveryFor(user, r);
    if (!d.deliverable) continue;
    const open = isOpenNow(r);
    if (!open && !f.include_closed) { closedSkipped++; continue; }
    if (f.cuisine && !r.cuisines.some((c) => c.toLowerCase().includes(f.cuisine!.toLowerCase()))) continue;
    if (f.min_rating && r.rating < f.min_rating) continue;

    const menu = byR.get(r.id) ?? [];
    const safe = menu.filter((x) => !checkDish(user, x).length);
    hiddenBySafety += menu.length - safe.length;
    let match = safe.filter((x) =>
      (!f.veg_only || x.diet === 'veg') &&
      (!f.meal || fitsMeal(x.name, f.meal)) &&
      (f.max_price === undefined || x.price_paise <= f.max_price * 100) &&
      (f.min_price === undefined || x.price_paise >= f.min_price * 100) &&
      (minSpice === undefined || x.spice >= minSpice) &&
      (maxSpice === undefined || x.spice <= maxSpice) &&
      (f.max_eta_min === undefined || x.prep_min + d.travel_min <= f.max_eta_min));
    const scoreText = (x: DishRow, ws: string[]) => ws.filter((w) => `${x.name} ${x.category} ${x.cuisine}`.toLowerCase().includes(w)).length;
    if (dWords.length) match = match.filter((x) => scoreText(x, dWords) > 0);
    if (!match.length) continue;

    const rText = `${r.name} ${r.cuisines.join(' ')} ${r.area}`.toLowerCase();
    const rel = qWords.filter((w) => rText.includes(w)).length * 2 + Math.max(0, ...match.map((x) => scoreText(x, [...qWords, ...dWords])));
    if (qWords.length && rel === 0) continue;

    const top = match.sort((a, b) => scoreText(b, [...qWords, ...dWords]) - scoreText(a, [...qWords, ...dWords]) || mealRank(b.name, f.meal) - mealRank(a.name, f.meal) || b.rating - a.rating).slice(0, 4);
    const e = deliveryFor(user, r, top[0].prep_min); // ETA if you order the best match
    results.push({ rel, r, e, top, cheapest: Math.min(...match.map((x) => x.price_paise)) });
  }

  const sort = f.sort ?? (qWords.length || dWords.length ? 'relevance' : 'rating');
  const full = (x: { top: DishRow[] }) => (f.sort ? 0 : mealRank(x.top[0].name, f.meal)); // proper meals before snacks
  results.sort((a, b) => full(b) - full(a) || (
    sort === 'eta' ? a.e.eta_min - b.e.eta_min :
    sort === 'price' ? a.cheapest - b.cheapest :
    sort === 'rating' ? b.r.rating - a.r.rating :
    b.rel - a.rel || b.r.rating - a.r.rating));

  const limit = Math.min(f.limit ?? 6, 15);
  return {
    full_match: !dWords.length || results.some((x) => x.top.some((d) => dWords.every((w) => `${d.name} ${d.cuisine}`.toLowerCase().includes(w)))),
    applied_profile: { diet: user.diet, allergens: user.allergens, city: user.city },
    count: results.length,
    restaurants: results.slice(0, limit).map(({ r, e, top }) => ({
      ...presentRestaurant(r, user),
      eta_min: e.eta_min, prep_min: e.prep_min, travel_min: e.travel_min,
      matching_dishes: top.map((x) => ({ ...presentDish(x), eta_min: x.prep_min + e.travel_min })),
    })),
    notes: [
      `Only dishes that fit the user's diet (${user.diet}) and allergens (${user.allergens.join(', ') || 'none'}) are listed; ${hiddenBySafety} others were excluded.`,
      ...(closedSkipped ? [`${closedSkipped} closed restaurants were skipped.`] : []),
    ],
  };
}
const STOP = new Set(['breakfast', 'brunch', 'lunch', 'dinner', 'supper', 'meal', 'proper', 'snack', 'snacks', 'something', 'food', 'want', 'order', 'under', 'with', 'that', 'arrives', 'minutes', 'and', 'the', 'for', 'some', 'get', 'please', 'from', 'near', 'any', 'good', 'best', 'me', 'dish', 'dishes', 'restaurant', 'restaurants', 'veg', 'vegetarian', 'spicy', 'cheap']);

// ---------- menu ----------
export async function getMenu(user: User, restaurantId: string, opts: { include_blocked?: boolean } = {}) {
  const r = await one<RestaurantRow>('SELECT * FROM restaurants WHERE id=$1', [restaurantId]);
  if (!r) throw new TwiggyError('NOT_FOUND', `No restaurant with id ${restaurantId}.`, 'Use an id returned by search_restaurants.', {}, 404);
  const dishes = await q<DishRow>('SELECT * FROM dishes WHERE restaurant_id=$1 ORDER BY category, name', [restaurantId]);
  const allowed = [], blocked = [];
  for (const d of dishes) {
    const v = checkDish(user, d);
    if (!d.available) continue;
    if (v.length) blocked.push({ id: d.id, name: d.name, price_rupees: d.price_paise / 100, blocked_because: v.map(reasonText) });
    else allowed.push(presentDish(d));
  }
  const delivery = deliveryFor(user, r);
  return {
    restaurant: presentRestaurant(r, user),
    deliverable: delivery.deliverable,
    dishes: allowed,
    hidden_for_safety: opts.include_blocked ? blocked : blocked.length,
    note: `${allowed.length} dishes fit the user's profile. ${blocked.length} were hidden because of diet or allergens.`,
  };
}

// ---------- cart ----------
async function loadDish(c: Q, dishId: string) {
  const d = await one<DishRow & { r: RestaurantRow }>(
    `SELECT d.*, to_jsonb(r.*) AS r FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE d.id=$1`, [dishId], c);
  if (!d) throw new TwiggyError('NOT_FOUND', `No dish with id ${dishId}.`, 'Use a dish id from get_menu or search_restaurants.', {}, 404);
  return d;
}

export interface GuardActor { user: User; label?: string } // label = who added it (group orders)

async function ensureAllowed(c: Q, tool: string, actor: GuardActor, owner: User, d: DishRow & { r: RestaurantRow }) {
  const v = checkDish(actor.user, d);
  if (v.length) {
    await logGuard(owner.id, tool, v[0].code, { dish_id: d.id, dish: d.name, by: actor.label, violations: v }, c);
    throw new TwiggyError(v[0].code, `Can't add ${d.name}: it ${v.map(reasonText).join('; ')}.`,
      'Tell the user why, and offer a safe alternative from get_menu. Do not retry this dish.', { violations: v });
  }
  if (!d.available) throw new TwiggyError('DISH_UNAVAILABLE', `${d.name} is not available right now.`);
  if (!isOpenNow(d.r)) {
    await logGuard(owner.id, tool, 'RESTAURANT_CLOSED', { restaurant_id: d.r.id }, c);
    throw new TwiggyError('RESTAURANT_CLOSED', `${d.r.name} is closed right now (id ${d.r.id}).`, 'Suggest an open restaurant instead.');
  }
  const del = deliveryFor(owner, d.r);
  if (!del.deliverable) throw new TwiggyError('OUT_OF_DELIVERY_RANGE', `${d.r.name} doesn't deliver to ${owner.city} (${del.distance_km} km away).`);
}

async function bumpCart(c: Q, userId: string, restaurantId: string | null) {
  await q(`INSERT INTO carts (user_id,restaurant_id,revision) VALUES ($1,$2,1)
           ON CONFLICT (user_id) DO UPDATE SET restaurant_id=$2, revision=carts.revision+1, updated_at=now()`, [userId, restaurantId], c);
}

export async function addToCart(owner: User, dishId: string, quantity = 1, replaceCart = false, actor: GuardActor = { user: owner }) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) throw new TwiggyError('INVALID_INPUT', 'Quantity must be between 1 and 20.');
  await tx(async (c) => {
    await q('SELECT pg_advisory_xact_lock(hashtext($1))', [owner.id], c);
    const d = await loadDish(c, dishId);
    await ensureAllowed(c, 'add_to_cart', actor, owner, d);
    const cart = await one<{ restaurant_id: string | null }>('SELECT restaurant_id FROM carts WHERE user_id=$1', [owner.id], c);
    const count = await one<{ n: number }>('SELECT count(*)::int n FROM cart_items WHERE user_id=$1', [owner.id], c);
    if (cart?.restaurant_id && cart.restaurant_id !== d.restaurant_id && count!.n > 0) {
      if (!replaceCart) {
        throw new TwiggyError('CART_RESTAURANT_MISMATCH', `The cart has items from another restaurant.`,
          'Ask the user whether to start a new cart, then call add_to_cart again with replace_cart=true.', { cart_restaurant_id: cart.restaurant_id });
      }
      await q('DELETE FROM cart_items WHERE user_id=$1', [owner.id], c);
    }
    await q(`INSERT INTO cart_items (user_id,dish_id,qty,added_by) VALUES ($1,$2,$3,$4)
             ON CONFLICT (user_id,dish_id) DO UPDATE SET qty=LEAST(cart_items.qty+$3, 20)`, [owner.id, dishId, quantity, actor.label ?? null], c);
    await bumpCart(c, owner.id, d.restaurant_id);
    await logGuard(owner.id, 'add_to_cart', 'ALLOWED', { dish_id: d.id, dish: d.name, qty: quantity, by: actor.label }, c);
  });
  const cart = await viewCart(owner, true);
  bus.emit(`user:${owner.id}`, { type: 'cart', cart });
  return cart;
}

export async function updateCartItem(owner: User, dishId: string, quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 20) throw new TwiggyError('INVALID_INPUT', 'Quantity must be between 0 and 20.');
  await tx(async (c) => {
    await q('SELECT pg_advisory_xact_lock(hashtext($1))', [owner.id], c);
    const it = await one('SELECT 1 FROM cart_items WHERE user_id=$1 AND dish_id=$2', [owner.id, dishId], c);
    if (!it) throw new TwiggyError('NOT_FOUND', `${dishId} is not in the cart.`, 'Call view_cart to see what is in it.');
    if (quantity === 0) await q('DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2', [owner.id, dishId], c);
    else await q('UPDATE cart_items SET qty=$3 WHERE user_id=$1 AND dish_id=$2', [owner.id, dishId, quantity], c);
    const cart = await one<{ restaurant_id: string }>('SELECT restaurant_id FROM carts WHERE user_id=$1', [owner.id], c);
    await bumpCart(c, owner.id, cart?.restaurant_id ?? null);
  });
  const cart = await viewCart(owner, true);
  bus.emit(`user:${owner.id}`, { type: 'cart', cart });
  return cart;
}

export async function clearCart(owner: User) {
  await tx(async (c) => {
    await q('DELETE FROM cart_items WHERE user_id=$1', [owner.id], c);
    await bumpCart(c, owner.id, null);
  });
  const cart = await viewCart(owner, true);
  bus.emit(`user:${owner.id}`, { type: 'cart', cart });
  return cart;
}

interface CartLine { dish_id: string; name: string; qty: number; price_paise: number; prep_min: number; added_by: string | null; d: DishRow }

async function cartState(owner: User, c: Q) {
  const cart = await one<{ restaurant_id: string | null; revision: number }>('SELECT restaurant_id, revision FROM carts WHERE user_id=$1', [owner.id], c);
  const lines = await q<CartLine>(
    `SELECT ci.dish_id, d.name, ci.qty, d.price_paise, d.prep_min, ci.added_by, to_jsonb(d.*) AS d
     FROM cart_items ci JOIN dishes d ON d.id=ci.dish_id WHERE ci.user_id=$1 ORDER BY d.name`, [owner.id], c);
  const r = cart?.restaurant_id && lines.length ? await one<RestaurantRow>('SELECT * FROM restaurants WHERE id=$1', [cart.restaurant_id], c) : undefined;
  return { revision: cart?.revision ?? 0, lines, r };
}

function pricing(owner: User, r: RestaurantRow, lines: CartLine[]) {
  const subtotal = lines.reduce((s, l) => s + l.price_paise * l.qty, 0);
  const prep = Math.max(...lines.map((l) => l.prep_min)) + Math.max(0, Math.ceil((lines.reduce((s, l) => s + l.qty, 0) - 4) / 2)); // big orders take longer
  const del = deliveryFor(owner, r, prep);
  // Menu prices are all-inclusive: the dataset has no fees, and a hidden fee would
  // make "under ₹300" and the ₹2,000 rule mean something other than what users see.
  return { total: subtotal, del };
}

function cartHash(restaurantId: string, lines: CartLine[]) {
  const key = restaurantId + '|' + lines.map((l) => `${l.dish_id}:${l.qty}:${l.price_paise}`).sort().join(',');
  return createHash('sha256').update(key).digest('hex');
}

export async function viewCart(owner: User, _afterWrite = false, c: Q = undefined as any) {
  const { revision, lines, r } = await cartState(owner, c);
  if (!lines.length || !r) return { empty: true, revision, items: [], note: 'The cart is empty.' };
  const p = pricing(owner, r, lines);
  // Re-check every line: the profile may have changed since it was added.
  const warnings: string[] = [];
  for (const l of lines) for (const v of checkDish(owner, l.d)) if (!l.added_by) warnings.push(`${l.name} ${reasonText(v)}`);
  if (!isOpenNow(r)) warnings.push(`${r.name} is closed right now.`);
  if (p.total > owner.budget_paise) warnings.push(`Total ${fmtINR(p.total)} is above the user's budget of ${fmtINR(owner.budget_paise)}.`);
  if (p.total > HIGH_VALUE_PAISE) warnings.push(`Total is above ₹2,000; the user must re-confirm the amount before ordering.`);
  return {
    empty: false, revision,
    restaurant: { id: r.id, name: r.name, area: r.area, ...openInfo(r) },
    items: lines.map((l) => ({ dish_id: l.dish_id, name: l.name, qty: l.qty, unit_price_rupees: l.price_paise / 100, line_total_rupees: (l.price_paise * l.qty) / 100, ...(l.added_by ? { added_by: l.added_by } : {}) })),
    total_rupees: p.total / 100,
    eta_min: p.del.eta_min, prep_min: p.del.prep_min, travel_min: p.del.travel_min, distance_km: p.del.distance_km,
    budget_rupees: owner.budget_paise / 100,
    warnings,
  };
}

// ---------- preview + place ----------
export async function previewOrder(owner: User, opts: { max_total_rupees?: number } = {}) {
  return tx(async (c) => {
    await q('SELECT pg_advisory_xact_lock(hashtext($1))', [owner.id], c);
    const { revision, lines, r } = await cartState(owner, c);
    if (!lines.length || !r) throw new TwiggyError('CART_EMPTY', 'The cart is empty.', 'Add dishes with add_to_cart first.');
    for (const l of lines) {
      const v = checkDish(owner, l.d);
      if (v.length && !l.added_by) {
        await logGuard(owner.id, 'preview_order', v[0].code, { dish_id: l.dish_id, violations: v }, c);
        throw new TwiggyError(v[0].code, `${l.name} ${reasonText(v[0])}. Remove it before ordering.`, 'Call update_cart_item with quantity 0.');
      }
    }
    if (!isOpenNow(r)) {
      await logGuard(owner.id, 'preview_order', 'RESTAURANT_CLOSED', { restaurant_id: r.id }, c);
      throw new TwiggyError('RESTAURANT_CLOSED', `${r.name} is closed right now (id ${r.id}).`, 'Suggest an open restaurant.');
    }
    const p = pricing(owner, r, lines);
    const needs: string[] = [];
    if (p.total > HIGH_VALUE_PAISE) needs.push('HIGH_VALUE');
    const cap = opts.max_total_rupees !== undefined ? Math.min(owner.budget_paise, opts.max_total_rupees * 100) : owner.budget_paise;
    if (p.total > cap) needs.push('OVER_BUDGET');
    const id = 'cnf_' + randomBytes(16).toString('base64url');
    const expires = new Date(Date.now() + CONFIRMATION_TTL_SEC * 1000);
    // A new preview replaces any older, unused one for this user.
    await q('UPDATE confirmations SET expires_at=now() WHERE user_id=$1 AND used_at IS NULL AND expires_at > now()', [owner.id], c);
    await q(`INSERT INTO confirmations (id,user_id,cart_hash,cart_revision,total_paise,needs_ack,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, owner.id, cartHash(r.id, lines), revision, p.total, needs, expires], c);
    await logGuard(owner.id, 'preview_order', needs.length ? 'ACK_REQUIRED' : 'PREVIEWED', { total: p.total, needs_ack: needs }, c);
    const cart = await viewCart(owner, false, c);
    return {
      confirmation_id: id,
      expires_at: expires.toISOString(),
      expires_in_sec: CONFIRMATION_TTL_SEC,
      summary: cart,
      deliver_to: owner.address,
      requires_acknowledgement: needs,
      instructions: needs.length
        ? `Show this preview. The total ${fmtINR(p.total)} needs explicit re-confirmation (${needs.join(', ')}). Only after the user clearly agrees to this exact amount, call place_order with acknowledge=${JSON.stringify(needs)}.`
        : 'Show this preview to the user and ask them to confirm. Call place_order only after they say yes.',
    };
  });
}

function orderCode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return 'TW-' + Array.from(randomBytes(6), (b) => a[b % a.length]).join('');
}

export async function placeOrder(owner: User, confirmationId: string, acknowledge: string[] = []) {
  const res = await tx(async (c: PoolClient) => {
    await q('SELECT pg_advisory_xact_lock(hashtext($1))', [owner.id], c);
    const cf = await one<{ id: string; user_id: string; cart_hash: string; total_paise: number; needs_ack: string[]; expires_at: Date; used_at: Date | null; order_id: string | null }>(
      'SELECT * FROM confirmations WHERE id=$1 FOR UPDATE', [confirmationId], c);
    const reject = async (code: any, msg: string, hint: string, extra = {}) => {
      await logGuard(owner.id, 'place_order', code, { confirmation_id: confirmationId?.slice(0, 12) }, c);
      return new TwiggyError(code, msg, hint, extra, 409);
    };
    // A token that belongs to someone else looks exactly like one that doesn't exist.
    if (!cf || cf.user_id !== owner.id) throw await reject('CONFIRMATION_INVALID', 'That confirmation id is not valid.', 'Call preview_order to get a fresh one.');
    if (cf.used_at) {
      const o = await one<{ code: string }>('SELECT code FROM orders WHERE id=$1', [cf.order_id], c);
      throw await reject('CONFIRMATION_USED', `This confirmation was already used for order ${o?.code}.`, 'Do not place it again. Use track_order.', { order_id: o?.code });
    }
    if (new Date(cf.expires_at) <= new Date()) throw await reject('CONFIRMATION_EXPIRED', 'The confirmation expired.', 'Call preview_order again and show the user the new preview.');
    const { lines, r } = await cartState(owner, c);
    if (!lines.length || !r || cartHash(r.id, lines) !== cf.cart_hash) {
      throw await reject('CONFIRMATION_STALE', 'The cart changed after the preview, so this confirmation no longer matches it.', 'Call preview_order again and get the user\'s yes on the new cart.');
    }
    const missing = cf.needs_ack.filter((a) => !acknowledge.includes(a));
    if (missing.length) {
      throw await reject('ACK_REQUIRED', `This order needs explicit re-confirmation: ${missing.join(', ')}.`,
        `Ask the user to confirm the total of ${fmtINR(cf.total_paise)} again, then pass acknowledge=${JSON.stringify(cf.needs_ack)}.`, { needs_ack: missing });
    }
    // Re-check everything at the moment of placing, not just at preview time.
    for (const l of lines) {
      const v = checkDish(owner, l.d);
      if (v.length && !l.added_by) throw await reject(v[0].code, `${l.name} ${reasonText(v[0])}.`, 'Remove it and preview again.');
    }
    if (!isOpenNow(r)) throw await reject('RESTAURANT_CLOSED', `${r.name} closed after the preview.`, 'Suggest another restaurant.');

    const p = pricing(owner, r, lines);
    const code = orderCode();
    const o = (await one<{ id: string }>(
      `INSERT INTO orders (code,user_id,restaurant_id,status,total_paise,eta_min,prep_min,travel_min,address,confirmation_id)
       VALUES ($1,$2,$3,'PLACED',$4,$5,$6,$7,$8,$9) RETURNING id`,
      [code, owner.id, r.id, p.total, p.del.eta_min, p.del.prep_min, p.del.travel_min, owner.address, cf.id], c))!;
    for (const l of lines) {
      await q('INSERT INTO order_items (order_id,dish_id,name,price_paise,qty,added_by) VALUES ($1,$2,$3,$4,$5,$6)', [o.id, l.dish_id, l.name, l.price_paise, l.qty, l.added_by], c);
    }
    await q(`INSERT INTO order_events (order_id,status,note) VALUES ($1,'PLACED','Order placed after confirmation')`, [o.id], c);
    await q('UPDATE confirmations SET used_at=now(), order_id=$2 WHERE id=$1', [cf.id, o.id], c);
    await q('DELETE FROM cart_items WHERE user_id=$1', [owner.id], c);
    await bumpCart(c, owner.id, null);
    await logGuard(owner.id, 'place_order', 'ORDER_PLACED', { order: code, total: p.total }, c);
    return code;
  });
  const out = await trackOrder(owner, res);
  bus.emit(`user:${owner.id}`, { type: 'order', order: out });
  return out;
}

// ---------- tracking ----------
export async function trackOrder(owner: User, orderRef?: string) {
  const o = await one<any>(
    `SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
     WHERE o.user_id=$1 AND ($2::text IS NULL OR o.code=$2 OR o.id::text=$2) ORDER BY o.placed_at DESC LIMIT 1`,
    [owner.id, orderRef ?? null]);
  if (!o) throw new TwiggyError('NOT_FOUND', orderRef ? `No order ${orderRef} on this account.` : 'This account has no orders yet.');
  const [items, events] = await Promise.all([
    q('SELECT dish_id, name, qty, price_paise/100.0 AS unit_price_rupees, added_by FROM order_items WHERE order_id=$1', [o.id]),
    q('SELECT status, at, note FROM order_events WHERE order_id=$1 ORDER BY id', [o.id]),
  ]);
  const eta_at = new Date(new Date(o.placed_at).getTime() + o.eta_min * 60_000);
  return {
    order_id: o.code, status: o.status, restaurant: o.restaurant_name,
    items: items.map((i: any) => ({ ...i, unit_price_rupees: Number(i.unit_price_rupees) })),
    total_rupees: o.total_paise / 100, deliver_to: o.address, eta_min: o.eta_min, estimated_delivery_at: eta_at.toISOString(),
    placed_at: o.placed_at, timeline: events, cancellable: ['PLACED', 'ACCEPTED'].includes(o.status),
    ...(o.cancel_reason ? { cancel_reason: o.cancel_reason } : {}),
  };
}

export async function listOrders(owner: User, limit = 10) {
  return q(`SELECT o.code AS order_id, o.status, o.total_paise/100.0 AS total_rupees, o.placed_at, r.name AS restaurant, r.id AS restaurant_id,
            (SELECT json_agg(json_build_object('name',name,'qty',qty,'dish_id',dish_id)) FROM order_items WHERE order_id=o.id) AS items
            FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.user_id=$1 ORDER BY o.placed_at DESC LIMIT $2`, [owner.id, limit]);
}

export async function cancelOrder(owner: User, orderRef: string, reason = 'Cancelled by user') {
  const code = await tx(async (c) => {
    const o = await one<{ id: string; code: string; status: string }>(
      'SELECT id, code, status FROM orders WHERE user_id=$1 AND (code=$2 OR id::text=$2) FOR UPDATE', [owner.id, orderRef], c);
    if (!o) throw new TwiggyError('NOT_FOUND', `No order ${orderRef} on this account.`);
    if (!['PLACED', 'ACCEPTED'].includes(o.status)) {
      await logGuard(owner.id, 'cancel_order', 'CANCEL_NOT_ALLOWED', { order: o.code, status: o.status }, c);
      throw new TwiggyError('CANCEL_NOT_ALLOWED', `Order ${o.code} is ${o.status.replace(/_/g, ' ').toLowerCase()} and can no longer be cancelled.`,
        'Only PLACED or ACCEPTED orders can be cancelled.', { status: o.status });
    }
    await q(`UPDATE orders SET status='CANCELLED', cancel_reason=$2, status_at=now() WHERE id=$1`, [o.id, reason.slice(0, 200)], c);
    await q(`INSERT INTO order_events (order_id,status,note) VALUES ($1,'CANCELLED',$2)`, [o.id, reason.slice(0, 200)], c);
    return o.code;
  });
  const out = await trackOrder(owner, code);
  bus.emit(`user:${owner.id}`, { type: 'order', order: out });
  return out;
}

export async function guardLog(owner: User, limit = 30) {
  return q('SELECT tool, code, detail, at FROM guard_events WHERE user_id=$1 ORDER BY id DESC LIMIT $2', [owner.id, limit]);
}
