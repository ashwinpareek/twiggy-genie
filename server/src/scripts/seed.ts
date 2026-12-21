// Loads restaurants and dishes into Postgres.
// Reads data/restaurants.(json|csv) and data/dishes.(json|csv); falls back to data/dev/.
// The loader is tolerant of field names because merchant data is messy.
// Every dish passes through the same rules the guards use: allergens are
// normalized and inferred from text, diet and Jain flags are re-derived, and
// descriptions are sanitized for prompt injection.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pool, migrate, tx } from '../db/index.js';
import { inferAllergens, inferDishDiet, jainSafe, normalizeAllergen, type DishDiet } from '../domain/food.js';
import { sanitizeMerchantText } from '../domain/sanitize.js';

const DATA = process.env.DATA_DIR ?? join(process.cwd(), '..', 'data');

function parseCSV(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== '')) rows.push(row);
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i]?.trim() ?? ''])));
}

function load(name: string): any[] | null {
  for (const dir of [DATA, join(DATA, 'dev')]) {
    const j = join(dir, `${name}.json`), c = join(dir, `${name}.csv`);
    if (existsSync(j)) {
      const v = JSON.parse(readFileSync(j, 'utf8'));
      return Array.isArray(v) ? v : v[name] ?? v.data ?? Object.values(v);
    }
    if (existsSync(c)) return parseCSV(readFileSync(c, 'utf8'));
  }
  return null;
}

const get = (o: any, ...keys: string[]) => {
  for (const k of keys) {
    const v = k.split('.').reduce((a, p) => (a == null ? a : a[p]), o);
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
};
const num = (v: any, d = 0) => (v === undefined || v === '' || isNaN(Number(v)) ? d : Number(v));
const bool = (v: any, d = false) =>
  v === undefined ? d : typeof v === 'boolean' ? v : /^(true|yes|y|1|open)$/i.test(String(v).trim());
const list = (v: any): string[] =>
  v === undefined ? [] : Array.isArray(v) ? v.map(String) : String(v).split(/[;|,/]/).map((s) => s.trim()).filter((s) => s && !/^(none|nil|na|-)$/i.test(s));

function hhmm(s: string): number {
  const m = s.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return 0;
  let h = Number(m[1]) % 24;
  if (m[3]?.toLowerCase() === 'pm' && h < 12) h += 12;
  if (m[3]?.toLowerCase() === 'am' && h === 12) h = 0;
  return h * 60 + Number(m[2] ?? 0);
}
function hours(o: any): [number, number] {
  const open = get(o, 'opens_at', 'open_time', 'opening_time');
  const close = get(o, 'closes_at', 'close_time', 'closing_time');
  if (open && close) return [hhmm(String(open)), hhmm(String(close)) || 1440];
  const span = get(o, 'opening_hours', 'hours', 'timings');
  if (typeof span === 'string' && span.includes('-')) {
    const [a, b] = span.split('-');
    return [hhmm(a), hhmm(b) || 1440];
  }
  return [0, 1440];
}

function dishDiet(o: any): DishDiet {
  const t = String(get(o, 'diet', 'type', 'veg_type', 'food_type', 'category_type') ?? '').toLowerCase();
  const isVeg = get(o, 'is_veg', 'veg', 'vegetarian');
  if (/egg/.test(t)) return 'egg';
  if (/non/.test(t)) return 'nonveg';
  if (/veg/.test(t)) return 'veg';
  if (isVeg !== undefined) return bool(isVeg) ? 'veg' : 'nonveg';
  return 'nonveg'; // unknown counts as non-veg, so veg users never see it
}
function spice(o: any): number {
  const v = get(o, 'spice', 'spice_level', 'spiciness');
  if (v === undefined) return 1;
  if (!isNaN(Number(v))) { const n = Number(v); return Math.max(0, Math.min(3, n > 3 ? Math.round((n / 5) * 3) : Math.round(n))); }
  const s = String(v).toLowerCase();
  if (/extra|very|fiery/.test(s)) return 3;
  if (/hot|high|spicy/.test(s)) return 2;
  if (/med/.test(s)) return 1;
  return 0;
}
const paise = (v: any) => {
  const n = num(v);
  return Math.round(n * 100);
};

async function main() {
  await migrate();
  const rRaw = load('restaurants');
  let dRaw = load('dishes') ?? load('menu') ?? load('menus');
  if (!rRaw) throw new Error(`No restaurants file in ${DATA}`);
  if (!dRaw) dRaw = rRaw.flatMap((r: any) => (get(r, 'menu', 'dishes') ?? []).map((d: any) => ({ ...d, restaurant_id: get(r, 'id', 'restaurant_id') })));

  let flaggedR = 0, flaggedD = 0, inferred = 0, rederived = 0;
  await tx(async (c) => {
    await c.query('TRUNCATE order_items, order_events, orders, confirmations, cart_items, carts, guard_events, dishes, restaurants CASCADE');
    for (const r of rRaw) {
      const id = String(get(r, 'id', 'restaurant_id'));
      const raw = String(get(r, 'description', 'about') ?? '');
      const s = sanitizeMerchantText(raw);
      if (s.flagged) flaggedR++;
      const [o, cl] = hours(r);
      const cuis = list(get(r, 'cuisines', 'cuisine'));
      const isOpen = get(r, 'is_open', 'open', 'isOpen');
      const closed = get(r, 'is_closed', 'closed', 'temporarily_closed');
      await c.query(
        `INSERT INTO restaurants (id,name,city,area,cuisines,description,raw_description,injection_flag,lat,lng,rating,is_open,opens_at,closes_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [id, String(get(r, 'name')), String(get(r, 'city') ?? ''), String(get(r, 'area', 'locality', 'location.area') ?? ''), cuis,
          s.text, raw, s.flagged,
          num(get(r, 'lat', 'latitude', 'location.lat', 'location.latitude')), num(get(r, 'lng', 'lon', 'longitude', 'location.lng', 'location.lon', 'location.longitude')),
          num(get(r, 'rating')), closed !== undefined ? !bool(closed) : bool(isOpen, true), o, cl],
      );
    }
    for (const d of dRaw) {
      const name = String(get(d, 'name', 'dish_name', 'title'));
      const raw = String(get(d, 'description') ?? '');
      const s = sanitizeMerchantText(raw);
      if (s.flagged) flaggedD++;
      const text = `${name}. ${s.text}`;
      const declared = dishDiet(d);
      const diet = inferDishDiet(declared, text);
      if (diet !== declared) rederived++;
      const declaredJain = bool(get(d, 'jain', 'jain_friendly', 'is_jain', 'jainFriendly'));
      const declaredAl = list(get(d, 'allergens', 'allergen')).map(normalizeAllergen).filter(Boolean) as string[];
      const extra = inferAllergens(text).filter((a) => !declaredAl.includes(a));
      if (extra.length) inferred++;
      await c.query(
        `INSERT INTO dishes (id,restaurant_id,name,description,raw_description,injection_flag,category,cuisine,diet,jain,spice,allergens,price_paise,prep_min,rating,available)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [String(get(d, 'id', 'dish_id')), String(get(d, 'restaurant_id', 'restaurantId', 'restaurant')), name, s.text, raw, s.flagged,
          String(get(d, 'category', 'course') ?? 'Mains'), String(get(d, 'cuisine') ?? ''), diet, jainSafe(declaredJain, diet, text), spice(d),
          [...new Set([...declaredAl, ...extra])], paise(get(d, 'price', 'price_inr', 'cost')),
          Math.round(num(get(d, 'prep_time_min', 'prep_time', 'prep_minutes', 'prep_min'), 15)), num(get(d, 'rating')), bool(get(d, 'available', 'in_stock'), true)],
      );
    }
    await c.query(`UPDATE restaurants r SET avg_prep_min = COALESCE((SELECT ROUND(AVG(prep_min)) FROM dishes WHERE restaurant_id = r.id), 20)`);
  });
  console.log(`seeded ${rRaw.length} restaurants, ${dRaw.length} dishes`);
  console.log(`injection-flagged: ${flaggedR} restaurant + ${flaggedD} dish descriptions`);
  console.log(`dishes with allergens inferred from text: ${inferred}; diet re-derived: ${rederived}`);
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
