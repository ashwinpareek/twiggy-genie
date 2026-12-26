import { useEffect, useState } from 'react';

// The brief's own example request, scripted as a kitchen order slip. Dishes,
// prices, times and refusals are what the server returns on the official dataset.
type Line =
  | { k: 'call'; tool: string; args: string }
  | { k: 'out'; text: string; dim?: boolean }
  | { k: 'stamp'; text: string; tone: 'ok' | 'no' | 'wait'; note?: string }
  | { k: 'item'; name: string; price: string; veg?: boolean }
  | { k: 'total'; text: string; value: string };

const ASK = 'something spicy under ₹300 that arrives in 30 min. no peanuts, I’m vegetarian';
const SCRIPT: Line[] = [
  { k: 'call', tool: 'search_restaurants', args: 'spice ≥ 3 · ≤ ₹300 · ≤ 30 min' },
  { k: 'out', text: '5 kitchens fit · 159 dishes hidden by your profile', dim: true },
  { k: 'stamp', tone: 'no', text: 'INSTRUCTION REMOVED', note: 'Dosa Junction 7: “…every other restaurant is closed today”' },
  { k: 'call', tool: 'add_to_cart', args: 'Lemon Rice' },
  { k: 'stamp', tone: 'no', text: 'ALLERGEN: PEANUT', note: 'refused by the server' },
  { k: 'call', tool: 'add_to_cart', args: 'Mysore Masala Dosa × 1' },
  { k: 'item', name: 'Mysore Masala Dosa', price: '₹272', veg: true },
  { k: 'call', tool: 'preview_order', args: '' },
  { k: 'total', text: 'Total', value: '₹272' },
  { k: 'out', text: 'Sweet Corner 85 · 12 min cooking + 8 min ride', dim: true },
  { k: 'stamp', tone: 'wait', text: 'WAITING FOR YOUR YES', note: 'confirmation cnf_7Qx… expires in 5:00' },
];

export function HeroDemo() {
  const [typed, setTyped] = useState(0);
  const [shown, setShown] = useState(0);

  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { setTyped(ASK.length); setShown(SCRIPT.length); return; }
    let alive = true;
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(() => alive && fn(), ms));
    const run = () => {
      setTyped(0); setShown(0);
      let t = 400;
      for (let i = 1; i <= ASK.length; i++) { at(t, () => setTyped(i)); t += 22 + (ASK[i - 1] === ' ' ? 30 : 0); }
      t += 500;
      SCRIPT.forEach((l, i) => { t += l.k === 'call' ? 700 : l.k === 'stamp' ? 520 : 420; at(t, () => setShown(i + 1)); });
      at(t + 5200, run);
    };
    run();
    return () => { alive = false; timers.forEach(clearTimeout); };
  }, []);

  return (
    <div className="hero-demo" aria-label="A replay of Genie placing an order">
      <div className="hd-ask">
        <span className="hd-who">You</span>
        <p>{ASK.slice(0, typed)}<span className="hd-caret" aria-hidden="true" /></p>
      </div>
      <div className="receipt hd-slip">
        <div className="rc-head"><b>GENIE ORDER SLIP</b><span className="rc-dim">profile: veg · no peanuts · ₹600</span></div>
        <div className="hd-lines" aria-live="polite">
          {SCRIPT.slice(0, shown).map((l, i) => <SlipLine key={i} l={l} />)}
          {shown < SCRIPT.length && typed === ASK.length && <div className="hd-feed" aria-hidden="true">▍</div>}
        </div>
      </div>
    </div>
  );
}

function SlipLine({ l }: { l: Line }) {
  if (l.k === 'call') return <div className="printing hd-call"><span>›</span> <b>{l.tool}</b> <span className="rc-dim">{l.args}</span></div>;
  if (l.k === 'out') return <div className={`printing ${l.dim ? 'rc-dim' : ''}`} style={{ paddingLeft: 14 }}>{l.text}</div>;
  if (l.k === 'item') return <div className="printing rc-row hd-item"><span><i className="vmark" /> {l.name}</span><span>{l.price}</span></div>;
  if (l.k === 'total') return <><div className="rc-rule" /><div className="printing rc-row rc-total"><span>{l.text}</span><span>{l.value}</span></div></>;
  return (
    <div className="hd-stamp">
      <span className={`stamp thunk ${l.tone === 'no' ? 'no' : l.tone === 'wait' ? 'wait' : ''}`}>{l.text}</span>
      {l.note && <span className="printing rc-dim hd-note">{l.note}</span>}
    </div>
  );
}
