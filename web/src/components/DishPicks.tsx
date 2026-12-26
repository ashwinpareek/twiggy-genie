import { useState } from 'react';
import { api, inr } from '../api';
import { DishArt, Spice, baseName } from './DishArt';
import type { ToolRun } from './Trace';

export type Pick = { id: string; name: string; diet: string; price: number; spice: number; eta?: number; rating?: number; place: string; placeId?: string };

// Turn the last search or menu result into cards. The server has already removed
// anything that breaks the user's diet or allergies, so every card is safe to add.
export function picksFrom(tools: ToolRun[], chosen: any[] = []): Pick[] {
  if (tools.some((t) => ['place_order', 'track_order', 'cancel_order'].includes(t.name))) return [];
  const t = [...tools].reverse().find((x) => x.ok && (x.name === 'search_restaurants' || x.name === 'get_menu'));
  if (!t?.output) return [];
  const taken = new Set(chosen.map((c) => c.dish_id));
  const card = (d: any, r: any): Pick => ({ id: d.id, name: d.name, diet: d.diet, price: d.price_rupees, spice: d.spice_level ?? 0, eta: d.eta_min ?? r?.eta_min, rating: d.rating, place: r?.name ?? '', placeId: r?.id });
  const all: Pick[] = t.name === 'get_menu'
    ? [...(t.output.dishes ?? [])].sort((a: any, b: any) => (b.rating ?? 0) - (a.rating ?? 0)).map((d: any) => card(d, t.output.restaurant))
    // one dish per restaurant first, then second choices, so the row isn't one kitchen
    : [0, 1, 2, 3].flatMap((k) => (t.output.restaurants ?? []).filter((r: any) => r.matching_dishes?.[k]).map((r: any) => card(r.matching_dishes[k], r)));
  const base = (n: string) => n.replace(/ \(.*/, '');
  const seen = new Set<string>(chosen.map((c) => base(c.name)));
  const free = all.filter((p) => !taken.has(p.id) && Number.isFinite(p.price));
  const fresh = free.filter((p) => !seen.has(base(p.name)) && seen.add(base(p.name)));
  // A narrow search may only have one or two dishes; then show other kitchens' versions.
  return (fresh.length >= 3 ? fresh : [...fresh, ...free.filter((p) => !fresh.includes(p))]).slice(0, 12);
}

export function DishPicks({ picks, also, cart, onCart }: { picks: Pick[]; also: boolean; cart: any; onCart: (c: any) => void }) {
  const [swap, setSwap] = useState(''); // dish waiting for "start a new cart?"
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const inCart = new Set((cart?.items ?? []).map((i: any) => i.dish_id));

  async function add(p: Pick) {
    setErr('');
    setBusy(p.id);
    try { onCart(await api('/api/cart/items', { method: 'POST', json: { dish_id: p.id, quantity: 1, replace_cart: swap === p.id } })); setSwap(''); }
    catch (e: any) { if (e.code === 'CART_RESTAURANT_MISMATCH') setSwap(p.id); else setErr(e.message); }
    finally { setBusy(''); }
  }

  const buy = (p: Pick) => (inCart.has(p.id) ? <span className="stamp">IN CART</span>
    : <button className={`btn small ${swap === p.id ? 'haldi' : 'ghost'}`} disabled={busy === p.id} onClick={() => add(p)} aria-label={swap === p.id ? `Start a new cart with ${p.name}` : `Add ${p.name} from ${p.place}`}>{swap === p.id ? 'New cart?' : 'Add'}</button>);
  const facts = (p: Pick) => <span className="pk-facts"><Spice level={p.spice} />{p.eta !== undefined && <span>{p.eta} min</span>}{p.rating ? <span aria-label={`Rated ${p.rating}`}>★ {p.rating}</span> : null}</span>;
  // "Veg Manchurian options": one dish, several kitchens. One photo and a list, not the same card six times.
  const same = picks.length > 1 && picks.every((p) => baseName(p.name) === baseName(picks[0].name));

  return (
    <div className="picks">
      <h3>{same ? `${baseName(picks[0].name)}, ${picks.length} ways` : also ? 'Also fits you' : 'These fit you'}</h3>
      {same ? (
        <div className="same">
          <DishArt name={picks[0].name} size={200} />
          <ul>{picks.map((p) => (
            <li key={p.id}>
              <div><b>{p.place}<small>{p.name.match(/\((.*)\)$/)?.[1] ?? 'Standard'}</small></b>{facts(p)}</div>
              <strong>{inr(p.price)}</strong>
              {buy(p)}
            </li>
          ))}</ul>
        </div>
      ) : (
      <ul tabIndex={0} aria-label="Dishes that fit your profile">
        {picks.map((p) => (
          <li key={p.id} className="pick">
            <DishArt name={p.name} size={104} />
            <b><span className={`vmark ${p.diet}`} role="img" aria-label={p.diet} /><span>{p.name}</span></b>
            <span className="pk-place">{p.place}</span>
            {facts(p)}
            <span className="pk-buy">
              <strong>{inr(p.price)}</strong>
              {buy(p)}
            </span>
          </li>
        ))}
      </ul>
      )}
      {swap && <p className="pk-swap" role="status">Your cart is from {cart?.restaurant?.name ?? 'another restaurant'}, and an order comes from one kitchen. Tap “New cart?” to replace it.</p>}
      {err && <p className="cart-warn" role="alert">{err}</p>}
    </div>
  );
}
