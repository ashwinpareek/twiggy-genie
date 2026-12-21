// Context Genie gets before each turn: time of day, weather, and order history.
import { CITY_CENTERS, canonicalCity } from '../domain/geo.js';
import { listOrders } from '../services/commerce.js';
import type { User } from '../services/users.js';

export function timeOfDay(now = new Date()) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const h = ist.getUTCHours();
  const slot = h < 5 ? 'late night' : h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 19 ? 'evening snacks' : h < 23 ? 'dinner' : 'late night';
  return { slot, hour: h, label: ist.toISOString().slice(11, 16) + ' IST' };
}

interface Weather { temp_c: number; rain: boolean; label: string }
const wcache = new Map<string, { at: number; w: Weather | null }>();

// Open-Meteo needs no key. Cached for 30 minutes; failures just mean no weather hint.
export async function weatherFor(city: string): Promise<Weather | null> {
  const key = canonicalCity(city);
  const hit = wcache.get(key);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.w;
  const c = CITY_CENTERS[key];
  if (!c || process.env.WEATHER === 'off') return null;
  let w: Weather | null = null;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${c[0]}&longitude=${c[1]}&current=temperature_2m,precipitation,weather_code`, { signal: AbortSignal.timeout(2500) });
    const j: any = await r.json();
    const t = j.current.temperature_2m, code = j.current.weather_code, rain = j.current.precipitation > 0 || (code >= 51 && code <= 99);
    w = { temp_c: Math.round(t), rain, label: rain ? 'rainy' : t >= 32 ? 'hot' : t <= 18 ? 'chilly' : 'pleasant' };
  } catch { w = null; }
  wcache.set(key, { at: Date.now(), w });
  return w;
}

export function suggestionHint(slot: string, w: Weather | null) {
  const bits: string[] = [];
  if (slot === 'breakfast') bits.push('breakfast dishes like dosa, idli, poha or parathas');
  if (slot === 'lunch') bits.push('filling meals: thalis, biryani, rice bowls');
  if (slot === 'evening snacks') bits.push('snacks and chai-time bites: chaat, rolls, momos');
  if (slot === 'dinner') bits.push('dinner mains: curries with breads, biryani');
  if (slot === 'late night') bits.push('late-night comfort food from restaurants open now');
  if (w?.rain) bits.push('it is raining: hot soups, pakoras and chai go well');
  else if (w?.label === 'hot') bits.push(`it is hot (${w.temp_c}°C): cool drinks, salads, curd rice, kulfi`);
  else if (w?.label === 'chilly') bits.push(`it is cool (${w.temp_c}°C): warm soups and hot meals`);
  return bits.join('; ');
}

// "Your usual": the restaurant and dishes the user orders most.
export async function memoryFor(user: User) {
  const orders = (await listOrders(user, 15)) as any[];
  const delivered = orders.filter((o) => o.status !== 'CANCELLED');
  if (!delivered.length) return null;
  const byR = new Map<string, { name: string; id: string; n: number; dishes: Map<string, { name: string; id: string; n: number }> }>();
  for (const o of delivered) {
    const r = byR.get(o.restaurant_id) ?? { name: o.restaurant, id: o.restaurant_id, n: 0, dishes: new Map() };
    r.n++;
    for (const it of o.items ?? []) {
      const d = r.dishes.get(it.dish_id) ?? { name: it.name, id: it.dish_id, n: 0 };
      d.n += it.qty;
      r.dishes.set(it.dish_id, d);
    }
    byR.set(o.restaurant_id, r);
  }
  const fav = [...byR.values()].sort((a, b) => b.n - a.n)[0];
  return {
    usual: { restaurant: fav.name, restaurant_id: fav.id, times_ordered: fav.n, dishes: [...fav.dishes.values()].sort((a, b) => b.n - a.n).slice(0, 3) },
    last_order: { restaurant: delivered[0].restaurant, items: delivered[0].items, when: delivered[0].placed_at },
  };
}
