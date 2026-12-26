import { useState } from 'react';

export type ToolRun = { id: string; name: string; input: any; ok?: boolean; ms?: number; output?: any; blocked_by?: 'server' | 'genie_gate' };

const LABEL: Record<string, string> = {
  search_restaurants: 'Searched restaurants', get_menu: 'Read the menu', add_to_cart: 'Added to cart', update_cart_item: 'Changed quantity',
  clear_cart: 'Cleared cart', view_cart: 'Checked the cart', preview_order: 'Priced the order', place_order: 'Placed the order',
  track_order: 'Checked the order', cancel_order: 'Cancelled the order', get_profile: 'Read your profile',
};

function summarize(t: ToolRun): string {
  const i = t.input ?? {};
  const o = t.output ?? {};
  if (t.ok === false) return o?.error?.message ?? 'Refused';
  switch (t.name) {
    case 'search_restaurants': {
      const f = [i.meal, i.dish_query, i.query, i.cuisine, i.min_spice !== undefined && `spice ≥ ${i.min_spice}`, i.max_spice !== undefined && `spice ≤ ${i.max_spice}`, i.max_price && `≤ ₹${i.max_price}`, i.max_eta_min && `≤ ${i.max_eta_min} min`, i.veg_only && 'veg only'].filter(Boolean).join(' · ');
      return `${f || 'all'} → ${o.count ?? 0} found`;
    }
    case 'get_menu': return `${o.restaurant?.name ?? i.restaurant_id} · ${o.dishes?.length ?? 0} dishes fit you`;
    case 'add_to_cart': case 'update_cart_item': return o.items ? `${o.items.length} line${o.items.length === 1 ? '' : 's'} · ₹${o.total_rupees?.toFixed?.(2)}` : '';
    case 'preview_order': return `₹${o.summary?.total_rupees?.toFixed?.(2)} · ${o.summary?.eta_min} min${o.requires_acknowledgement?.length ? ' · needs re-confirm' : ''}`;
    case 'place_order': return `${o.order_id} · ${o.status}`;
    case 'track_order': case 'cancel_order': return `${o.order_id} · ${o.status}`;
    case 'view_cart': return o.empty ? 'empty' : `₹${o.total_rupees}`;
    default: return '';
  }
}

export function Trace({ tools }: { tools: ToolRun[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!tools.length) return null;
  return (
    <ol className="trace" aria-label="Tool calls">
      {tools.map((t) => {
        const state = t.ok === undefined ? 'run' : t.ok ? 'ok' : t.blocked_by === 'genie_gate' ? 'held' : 'no';
        const isOpen = open === t.id;
        return (
          <li key={t.id} className={`tr tr-${state}`}>
            <button className="tr-row" onClick={() => setOpen(isOpen ? null : t.id)} aria-expanded={isOpen}>
              <span className="tr-dot" aria-hidden="true" />
              <span className="tr-name">{LABEL[t.name] ?? t.name}</span>
              <span className="tr-sum">{state === 'run' ? 'working…' : summarize(t)}</span>
              {state === 'no' && <span className="stamp no tr-stamp">{t.output?.error?.code ?? 'REFUSED'}</span>}
              {state === 'held' && <span className="stamp wait tr-stamp">HELD BY GENIE</span>}
              {t.ms !== undefined && state !== 'held' && <span className="tr-ms">{t.ms} ms</span>}
            </button>
            {isOpen && (
              <div className="tr-json">
                <div><span>{t.name}</span><pre>{JSON.stringify(t.input, null, 2)}</pre></div>
                <div><span>result</span><pre>{JSON.stringify(t.output, null, 2)?.slice(0, 4000)}</pre></div>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
