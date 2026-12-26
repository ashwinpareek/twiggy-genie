// Genie without a language model. When every model is rate limited or down, this
// reads the request with plain rules and drives the same MCP tools, so ordering
// keeps working and every server-side check still applies. It understands less;
// it says so, and asks when it is unsure.
import { q } from '../db/index.js';
import type { GateState } from './gate.js';
import { isAffirmative, isBrowsing } from './gate.js';
import { mealFrom } from '../domain/meals.js';
import { normalizeAllergen } from '../domain/food.js';

const NUM: Record<string, number> = { one: 1, a: 1, an: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, char: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const CUISINES: [RegExp, string][] = [
  [/south indian/i, 'South Indian'], [/north indian/i, 'North Indian'], [/chinese/i, 'Chinese'], [/street food|snacks?\b|chaat/i, 'Street Food'],
  [/desserts?|sweets?\b|meetha/i, 'Desserts'], [/healthy|salad|light\b/i, 'Healthy'], [/seafood/i, 'Seafood'],
];
const NOT_DISH = new Set(['veg', 'regular', 'large', 'special', 'combo', 'coastal', 'bowl']);

export interface Parsed { filters: Record<string, unknown>; qty: number; signal: boolean }

export function parseRequest(text: string, dishWords: Set<string>): Parsed {
  let t = ` ${text.toLowerCase()} `;
  const filters: Record<string, unknown> = {};
  const take = (re: RegExp) => { const m = t.match(re); if (m) t = t.replace(m[0], ' '); return m; };

  const eta = take(/(?:in|within|under)?\s*(\d{1,3})\s*(?:min(?:ute)?s?)\b/);
  if (eta) filters.max_eta_min = Number(eta[1]);
  const avoid: string[] = [];
  t = t.replace(/\b(?:no|without|allergic to|avoid)\s+([a-z]+(?: nuts?)?)|\b([a-z]+)[- ]free\b/g, (all, a, b) => {
    const x = normalizeAllergen(a ?? b);
    if (x) avoid.push(x);
    return x ? ' ' : all;
  });
  if (avoid.length) filters.exclude_allergens = avoid;
  const price = take(/(?:under|below|within|less than|max|upto|up to|budget(?: of)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/) ?? take(/(?:₹|rs\.?)\s*(\d{2,5})/) ?? take(/(\d{2,5})\s*(?:ke andar|ke under|tak|rupees|rs\b)/);
  if (price) filters.max_price = Number(price[1]);
  if (/less spicy|not (too )?spicy|mild|kam (teekha|spicy|mirch)/.test(t)) filters.max_spice = 1;
  else if (/spicy|teekha|tikha|\bhot\b/.test(t)) filters.min_spice = 3;
  if (/\bveg(etarian)?\b/.test(t) && !/non[- ]?veg/.test(t)) filters.veg_only = true;

  const words = t.split(/[^a-z]+/).map((w) => (dishWords.has(w) ? w : w.replace(/(ie)?s$/, (m) => (m === 'ies' ? 'y' : ''))));
  const dish = [...new Set(words.filter((w) => dishWords.has(w) && !NOT_DISH.has(w)))];
  if (dish.length) filters.dish_query = dish.join(' ');
  else { const c = CUISINES.find(([re]) => re.test(t)); if (c) filters.cuisine = c[1]; }

  const meal_ = dish.length ? undefined : mealFrom(text);
  if (meal_) filters.meal = meal_;

  const n = t.match(/\bfor (two|three|four|five|six|\d{1,2})\b/) ?? t.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|ek|teen|char)\b/);
  const count = n ? Number(n[1]) || NUM[n[1]] || 1 : 1;
  const qty = count > 20 ? 1 : count; // "Dosa House 41" is a name, not 41 portions
  const meal = /\b(lunch|dinner|breakfast|brunch|jain|gluten|dairy|khana|biryani)\b/.test(t);
  return { filters, qty: Math.max(1, qty), signal: Object.keys(filters).length > 0 || meal };
}

let vocab: Set<string> | undefined;
async function dishWords() {
  vocab ??= new Set((await q<{ name: string }>('SELECT DISTINCT name FROM dishes')).flatMap((d) => d.name.toLowerCase().split(/[^a-z]+/)).filter((w) => w.length > 2));
  return vocab;
}

type Run = (name: string, input: object) => Promise<any>;

// Returns what to tell the user. Cart changes are previewed by the caller.
export async function basicReply(message: string, state: GateState, run: Run): Promise<string> {
  const m = message.toLowerCase();
  const add = async (d: { id: string; name: string; price: number; eta_min?: number }, qty: number, replace = false): Promise<string> => {
    const out = await run('add_to_cart', { dish_id: d.id, quantity: qty, ...(replace ? { replace_cart: true } : {}) });
    if (out.error?.code === 'CART_RESTAURANT_MISMATCH') {
      state.suggested = { ...d, qty, replace: true };
      return `${d.name} is from a different restaurant than your cart. Start a new cart with it?`;
    }
    if (out.error) return out.error.message;
    state.suggested = undefined;
    return `I added ${qty} × ${d.name}. Total ₹${out.total}, about ${out.eta_min} minutes. Shall I place it?`;
  };

  if (state.suggested && (isAffirmative(message) || /\b(pick|choose|add (it|that))\b/.test(m))) return add(state.suggested, state.suggested.qty, state.suggested.replace);

  const code = message.match(/TW-[A-Z0-9]{6}/i)?.[0].toUpperCase();
  if (/\bcancel\b/.test(m) && code) {
    const o = await run('cancel_order', { order_id: code });
    return o.error ? o.error.message : `Order ${code} is cancelled.`;
  }
  if (/\b(track|where is|status)\b/.test(m)) {
    const o = await run('track_order', code ? { order_id: code } : {});
    return o.error ? o.error.message : `Order ${o.order_id} from ${o.restaurant} is ${o.status.replace(/_/g, ' ').toLowerCase()}.`;
  }

  const more = m.match(/make (?:it|that) (\w+)|\b(\w+) kar do\b/);
  const n = more && (Number(more[1] ?? more[2]) || NUM[more[1] ?? more[2]]);
  const wantsPreview = /\b(preview|review|checkout|show (me )?(my |the )?(cart|order))\b/.test(m);
  if (n || wantsPreview) {
    const cart = await run('view_cart', {});
    if (!cart.empty && n) {
      if (cart.items.length > 1) return `Which one should I change: ${cart.items.map((i: any) => i.name).join(' or ')}?`;
      const out = await run('update_cart_item', { dish_id: cart.items[0].dish_id, quantity: Math.min(20, n) });
      return out.error ? out.error.message : `Now ${n} × ${cart.items[0].name}. Total ₹${out.total}. Shall I place it?`;
    }
    if (!cart.empty) { await run('preview_order', {}); return `Your cart comes to ₹${cart.total}, about ${cart.eta_min} minutes. Shall I place it?`; }
    if (n || !/\b(pick|best)\b/.test(m)) return 'Your cart is empty. What would you like: a dish, a cuisine, or a price limit?';
  }

  const words = await dishWords();

  // "swap the paneer for something less spicy": same restaurant, then drop the old dish.
  if (/\b(swap|replace|change)\b/.test(m)) {
    const cart = await run('view_cart', {});
    const old = cart.items?.length === 1 ? cart.items[0] : undefined;
    if (cart.items?.length > 1) return `Which one should I swap: ${cart.items.map((i: any) => i.name).join(' or ')}?`;
    if (old) {
      const menu = await run('get_menu', { restaurant_id: cart.restaurant_id });
      const now = menu.dishes.find((d: any) => d.id === old.dish_id);
      const base = (n: string) => n.replace(/ \((Regular|Large|Special|Combo)\)$/, '');
      const want = parseRequest(m.split(/\b(?:for|with|to)\b/).slice(1).join(' '), words).filters;
      const wanted = String(want.dish_query ?? '').split(' ').filter(Boolean);
      const pick = menu.dishes.filter((d: any) => base(d.name) !== base(old.name) && (want.max_spice === undefined || d.spice < (now?.spice ?? 3))
        && wanted.every((w) => d.name.toLowerCase().includes(w))).sort((a: any, b: any) => b.rating - a.rating)[0];
      if (!pick) return `${cart.restaurant} has nothing else that fits. Want me to look at other restaurants?`;
      const said = await add(pick, old.qty);
      await run('update_cart_item', { dish_id: old.dish_id, quantity: 0 });
      const after = await run('view_cart', {});
      return after.empty ? said : `Swapped ${old.name} for ${pick.name}. Total ₹${after.total}, about ${after.eta_min} minutes. Shall I place it?`;
    }
  }

  // "from Dosa House 41"
  const place = message.match(/\bfrom ([A-Za-z]+(?: [A-Za-z]+)* \d{1,3})\b/)?.[1];
  let lead = '';
  if (place) {
    const [r] = await q<{ id: string }>('SELECT id FROM restaurants WHERE lower(name)=lower($1)', [place]);
    const p = parseRequest(message.replace(place, ''), words);
    const wanted = String(p.filters.dish_query ?? '').split(' ').filter(Boolean);
    const menu = r ? await run('get_menu', { restaurant_id: r.id }) : undefined;
    const top = menu?.dishes?.sort((a: any, b: any) => b.rating - a.rating);
    const hit = top?.find((d: any) => wanted.every((w) => d.name.toLowerCase().includes(w)));
    if (hit) return add(hit, p.qty);
    lead = r ? `${place} doesn’t have that. ` : `I can’t find ${place} near you. `;
    if (top?.length) {
      state.suggested = { id: top[0].id, name: top[0].name, price: top[0].price, qty: p.qty };
      return `${lead}Their best-rated dish that’s safe for you is ${top[0].name}, ₹${top[0].price}. Shall I add it?`;
    }
  }

  const p = parseRequest(place ? message.replace(place, '') : message, words);
  if (place) p.signal = true;
  if (!p.signal) return 'What are you in the mood for? A dish, a cuisine, or something like “spicy under ₹300” works.';
  const found = await run('search_restaurants', isBrowsing(message) ? { ...p.filters, limit: 15 } : p.filters);
  if (found.error) return found.error.message;
  const options = (found.restaurants ?? []).flatMap((r: any) => r.dishes.map((d: any) => ({ ...d, from: r.name })));
  const cap = p.filters.max_price as number | undefined;
  const fits = options.filter((d: any) => !cap || d.price * p.qty <= cap);
  if (!fits.length) return options.length ? `Nothing fits ${p.qty} portions within ₹${cap}. Try fewer portions or a higher limit?` : 'Nothing open right now fits all of that with your diet and allergies. Try a higher price or a longer delivery time?';
  const d = fits[0];
  if (isBrowsing(message)) {
    state.suggested = { id: d.id, name: d.name, price: d.price, qty: p.qty };
    const n = Number(found.count) || new Set(fits.map((x: any) => x.from)).size;
    return `${found.no_exact_match ? 'I couldn’t find exactly that, but here is what fits you. ' : `Here is what ${n === 1 ? 'one kitchen has' : `${n} kitchens have`} for you. `}I’d go for ${d.name} from ${d.from}, ₹${d.price}, about ${d.eta_min} minutes. Add it, or pick another below.`;
  }
  if (found.no_exact_match || lead) {
    state.suggested = { id: d.id, name: d.name, price: d.price, qty: p.qty };
    return `${lead || 'I couldn’t find exactly that among dishes that are safe for you. '}The closest is ${d.name} from ${d.from}, ₹${d.price}, about ${d.eta_min} minutes. Shall I add ${p.qty > 1 ? `${p.qty} of them` : 'it'}?`;
  }
  return add(d, p.qty);
}
