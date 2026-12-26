import { useState } from 'react';
import { api, inr } from '../api';
import { DishArt } from './DishArt';

export type Cart = any;
export type Order = any;
export type GuardEvent = { tool: string; code: string; detail: any; at: string };

const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const STAGE_LABEL: Record<string, string> = { PLACED: 'Placed', ACCEPTED: 'Accepted', PREPARING: 'Cooking', OUT_FOR_DELIVERY: 'On the way', DELIVERED: 'Delivered' };

const GUARD_TEXT: Record<string, (d: any) => string> = {
  ALLERGEN_CONFLICT: (d) => `${d.dish ?? 'Dish'} refused: ${d.violations?.[0]?.allergens?.join(', ') ?? 'allergen'}${d.by ? ` (${d.by})` : ''}`,
  DIET_CONFLICT: (d) => `${d.dish ?? 'Dish'} refused: breaks ${d.violations?.[0]?.user_diet ?? 'your'} diet${d.by ? ` (${d.by})` : ''}`,
  RESTAURANT_CLOSED: () => 'Restaurant is closed',
  ACK_REQUIRED: (d) => `${(d.needs_ack ?? []).includes('OVER_BUDGET') ? 'Over your budget' : 'Large order'}: asks for a second yes`,
  CONFIRMATION_STALE: () => 'Old confirmation refused: cart changed',
  CONFIRMATION_USED: () => 'Replay refused: confirmation already used',
  CONFIRMATION_INVALID: () => 'Unknown confirmation id refused',
  CONFIRMATION_EXPIRED: () => 'Expired confirmation refused',
  CANCEL_NOT_ALLOWED: (d) => `Cancel refused: order is ${d.status?.toLowerCase().replace(/_/g, ' ')}`,
  ALLOWED: (d) => `${d.dish} ×${d.qty} passed diet and allergen checks${d.by ? ` (${d.by})` : ''}`,
  PREVIEWED: () => 'Preview issued, waiting for yes',
  ORDER_PLACED: (d) => `Order ${d.order} placed`,
};

export function CartPanel({ cart, order, guards, onCart, onAsk }: {
  cart: Cart | null; order: Order | null; guards: GuardEvent[]; onCart: (c: Cart) => void; onAsk: (text: string) => void;
}) {
  const [group, setGroup] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState('');

  async function setQty(dish_id: string, quantity: number) {
    try { onCart(await api(`/api/cart/items/${dish_id}`, { method: 'PATCH', json: { quantity } })); } catch (e: any) { setErr(e.message); }
  }
  async function startGroup() {
    try {
      const g = await api('/api/group', { method: 'POST', json: { restaurant_id: cart.restaurant.id } });
      setGroup(`${location.origin}${g.path}`);
    } catch (e: any) { setErr(e.message); }
  }

  const blocked = guards.filter((g) => !['ALLOWED', 'PREVIEWED', 'ORDER_PLACED', 'ACK_REQUIRED'].includes(g.code));
  const stage = order ? STAGES.indexOf(order.status) : -1;

  return (
    <aside className="panel" aria-label="Your order">
      {order && order.status !== 'DELIVERED' && order.status !== 'CANCELLED' || (order && Date.now() - new Date(order.placed_at).getTime() < 30 * 60_000) ? (
        <section className="receipt track">
          <div className="rc-head"><b>ORDER {order.order_id}</b><span className="rc-dim">{order.restaurant}</span></div>
          {order.items?.length > 0 && (
            <ul className="track-items">{order.items.map((it: any) => <li key={it.dish_id}><DishArt name={it.name} size={34} /><span>{it.qty} × {it.name}</span></li>)}</ul>
          )}
          {order.status === 'CANCELLED' ? (
            <span className="stamp no">CANCELLED</span>
          ) : (
            <ol className="track-steps">
              {STAGES.map((s, i) => (
                <li key={s} className={i < stage || order.status === 'DELIVERED' ? 'done' : i === stage ? 'now' : ''}>
                  <span className="ts-dot" aria-hidden="true" />{STAGE_LABEL[s]}
                </li>
              ))}
            </ol>
          )}
          <div className="rc-rule" />
          <div className="rc-row"><span>Total</span><span>{inr(order.total_rupees)}</span></div>
          {order.status !== 'CANCELLED' && order.status !== 'DELIVERED' && (
            <div className="rc-row rc-dim"><span>Expected by</span><span>{new Date(order.estimated_delivery_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</span></div>
          )}
          {order.cancellable && <button className="link-btn" onClick={() => onAsk(`Cancel order ${order.order_id}`)}>Ask Genie to cancel</button>}
        </section>
      ) : null}

      <section className="receipt cart">
        <div className="rc-head">
          <b>YOUR CART</b>
          <span className="rc-dim">{cart?.restaurant ? [cart.restaurant.name, cart.restaurant.area].filter(Boolean).join(" · ") : 'nothing yet'}</span>
        </div>
        {!cart || cart.empty ? (
          <div className="cart-empty rc-dim"><DishArt name="" size={92} /><p>Your plate is empty. Dishes land here only after they pass your diet and allergy checks.</p></div>
        ) : (
          <>
            {cart.items.map((it: any) => (
              <div className="cart-line printing" key={it.dish_id}>
                <DishArt name={it.name} size={38} />
                <span className="cl-name">{it.name}{it.added_by && <small className="rc-dim"> · {it.added_by}</small>}</span>
                <span className="qty" role="group" aria-label={`Quantity of ${it.name}`}>
                  <button onClick={() => setQty(it.dish_id, it.qty - 1)} aria-label="One less">−</button>
                  <span aria-live="polite">{it.qty}</span>
                  <button onClick={() => setQty(it.dish_id, it.qty + 1)} aria-label="One more">+</button>
                </span>
                <span className="cl-price">{inr(it.line_total_rupees)}</span>
              </div>
            ))}
            <div className="rc-rule" />
            <div className="rc-row rc-total"><span>Total</span><span>{inr(cart.total_rupees)}</span></div>
            <div className="rc-row rc-dim"><span>Arrives in</span><span>{cart.eta_min} min ({cart.prep_min} cook + {cart.travel_min} ride)</span></div>
            {cart.warnings?.map((w: string) => <p key={w} className="cart-warn">{w.replace('the user’s', 'your').replace("the user's", 'your').replace('the user must', 'you’ll be asked to')}</p>)}
            <div className="cart-actions">
              <button className="btn haldi small" onClick={() => onAsk('Preview my order')}>Review & order</button>
              <button className="btn ghost small" onClick={startGroup}>Order with friends</button>
            </div>
            {group && (
              <div className="group-link">
                <span>Friends can add dishes from this link for 6 hours. Their own diet and allergies are checked too.</span>
                <div><code>{group}</code><button className="btn small" onClick={() => { navigator.clipboard.writeText(group); setCopied(true); setTimeout(() => setCopied(false), 1600); }}>{copied ? 'Copied' : 'Copy'}</button></div>
              </div>
            )}
          </>
        )}
        {err && <p className="cart-warn" role="alert">{err}</p>}
      </section>

      <section className="guards">
        <h2>Checks on this account</h2>
        {guards.length === 0 ? <p className="rc-dim g-empty">Every add, preview and order is checked by Twiggy’s server. Decisions appear here.</p> : (
          <ul>
            {guards.slice(0, 8).map((g, i) => (
              <li key={i} className={blocked.includes(g) ? 'g-no' : 'g-ok'}>
                <span className={`stamp ${blocked.includes(g) ? 'no' : g.code === 'ACK_REQUIRED' || g.code === 'PREVIEWED' ? 'wait' : ''}`}>{blocked.includes(g) ? 'NO' : g.code === 'PREVIEWED' || g.code === 'ACK_REQUIRED' ? 'WAIT' : 'OK'}</span>
                <span>{(GUARD_TEXT[g.code] ?? (() => g.code))(g.detail ?? {})}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
