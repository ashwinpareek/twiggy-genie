// Order lifecycle simulator: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.
// Each order's stage times come from its own prep and travel estimates, compressed
// by SIM_SPEED so a demo order finishes in a couple of minutes instead of 40.
import { q, tx, one } from '../db/index.js';
import { bus } from './bus.js';

const SPEED = Number(process.env.SIM_SPEED ?? 20); // 20× faster than real time
const NEXT: Record<string, string> = { PLACED: 'ACCEPTED', ACCEPTED: 'PREPARING', PREPARING: 'OUT_FOR_DELIVERY', OUT_FOR_DELIVERY: 'DELIVERED' };
const NOTE: Record<string, string> = {
  ACCEPTED: 'Restaurant accepted the order',
  PREPARING: 'Kitchen started preparing',
  OUT_FOR_DELIVERY: 'Rider picked up the order',
  DELIVERED: 'Delivered. Enjoy your meal!',
};

// Real minutes each stage lasts before moving on.
function stageMinutes(status: string, o: { prep_min: number; travel_min: number }) {
  switch (status) {
    // Kept long enough in real seconds that a person (or an agent) can still cancel.
    case 'PLACED': return (30 / 60) * SPEED;
    case 'ACCEPTED': return (20 / 60) * SPEED;
    case 'PREPARING': return Math.max(2, o.prep_min - 2.5);
    case 'OUT_FOR_DELIVERY': return o.travel_min;
    default: return Infinity;
  }
}

export async function tick(now = Date.now()) {
  const active = await q<{ id: string; user_id: string; code: string; status: string; status_at: Date; prep_min: number; travel_min: number }>(
    `SELECT id, user_id, code, status, status_at, prep_min, travel_min FROM orders WHERE status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY')`);
  for (const o of active) {
    const dueAt = new Date(o.status_at).getTime() + (stageMinutes(o.status, o) * 60_000) / SPEED;
    if (now < dueAt) continue;
    const next = NEXT[o.status];
    const moved = await tx(async (c) => {
      // Conditional update: if the user cancelled in the meantime, nothing happens.
      const r = await one(`UPDATE orders SET status=$2, status_at=now() WHERE id=$1 AND status=$3 RETURNING id`, [o.id, next, o.status], c);
      if (!r) return false;
      await q('INSERT INTO order_events (order_id,status,note) VALUES ($1,$2,$3)', [o.id, next, NOTE[next]], c);
      return true;
    });
    if (moved) bus.emit(`user:${o.user_id}`, { type: 'order_status', order_id: o.code, status: next, note: NOTE[next], at: new Date().toISOString() });
  }
}

export function startSimulator(everyMs = 2000) {
  const t = setInterval(() => tick().catch((e) => console.error('simulator', e)), everyMs);
  t.unref();
  return t;
}
