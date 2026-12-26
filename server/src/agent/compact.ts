// What the model sees of a tool result. Smaller requests are faster and cheaper,
// and merchant-written descriptions are left out entirely: Genie never needs them.

const dish = (d: any) => ({ id: d.id, name: d.name, price: d.price_rupees, spice: d.spice_level, ...(d.eta_min ? { eta_min: d.eta_min } : { prep_min: d.prep_min }), rating: d.rating, ...(d.allergens?.length ? { allergens: d.allergens } : {}) });
const cart = (c: any) => c.empty ? { empty: true } : {
  restaurant: c.restaurant.name, restaurant_id: c.restaurant.id, items: c.items.map((i: any) => ({ dish_id: i.dish_id, name: i.name, qty: i.qty, price: i.unit_price_rupees })),
  total: c.total_rupees, eta_min: c.eta_min, ...(c.warnings?.length ? { warnings: c.warnings } : {}),
};

export function forModel(o: any): any {
  if (!o || o.error) return o;
  if (Array.isArray(o.restaurants)) {
    return {
      count: o.count, ...(o.no_exact_match ? { no_exact_match: true, note: o.notes[0] } : {}),
      restaurants: o.restaurants.slice(0, 5).map((r: any) => ({ id: r.id, name: r.name, cuisine: r.cuisines.join(', '), rating: r.rating, ...(r.open_now ? {} : { closed: true }), dishes: r.matching_dishes.slice(0, 3).map(dish) })),
    };
  }
  if (o.dishes && o.restaurant) return { restaurant: o.restaurant.name, open: o.restaurant.open_now, dishes: o.dishes.map(dish), note: o.note };
  if (o.confirmation_id) return { confirmation_id: o.confirmation_id, ...cart(o.summary), requires_acknowledgement: o.requires_acknowledgement };
  if (o.order_id) return { order_id: o.order_id, status: o.status, restaurant: o.restaurant, items: o.items.map((i: any) => `${i.qty} × ${i.name}`), total: o.total_rupees, eta_min: o.eta_min, cancellable: o.cancellable };
  if ('empty' in o) return cart(o);
  return o;
}

// Some providers reject a whole reply if one argument is out of range. The MCP
// server validates anyway and its error lets the model correct itself.
export function looseSchema(s: any): any {
  if (Array.isArray(s)) return s.map(looseSchema);
  if (!s || typeof s !== 'object') return s;
  const drop = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'maxLength', 'minLength', '$schema']);
  return Object.fromEntries(Object.entries(s).filter(([k]) => !drop.has(k)).map(([k, v]) => [k, looseSchema(v)]));
}
