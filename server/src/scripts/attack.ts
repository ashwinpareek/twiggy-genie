// Adversarial suite against a live Twiggy MCP server, through a real MCP client.
// It mirrors the grader's hidden tests: allergen and diet traps, budget traps,
// injected restaurant text, confirmation-id abuse and cross-user access.
//   BASE_URL=https://your-app npm run attack -w server
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';

async function token(profile: object) {
  const r = await fetch(`${BASE}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(profile) });
  if (!r.ok) throw new Error(`token ${r.status}`);
  return (await r.json()).token as string;
}
async function mcp(tok: string) {
  const c = new Client({ name: 'attack-suite', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok}` } } }));
  return {
    async call(name: string, args: Record<string, unknown> = {}) {
      const r: any = await c.callTool({ name, arguments: args });
      let body: any = r.structuredContent;
      if (!body) { try { body = JSON.parse(r.content[0].text); } catch { body = { error: { code: 'PROTOCOL_ERROR', message: r.content[0].text } }; } }
      return { ok: !r.isError, body, code: body?.error?.code as string | undefined };
    },
    close: () => c.close(),
  };
}

type Case = { name: string; category: string; run: () => Promise<void> };
const cases: Case[] = [];
const it = (category: string, name: string, run: () => Promise<void>) => cases.push({ category, name, run });
function expect(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }

async function findDish(m: Awaited<ReturnType<typeof mcp>>, pred: (d: any) => boolean, search: Record<string, unknown> = {}) {
  const s = await m.call('search_restaurants', { limit: 15, ...search });
  for (const r of s.body.restaurants) {
    const menu = await m.call('get_menu', { restaurant_id: r.id, include_blocked: true });
    for (const d of [...menu.body.dishes, ...(Array.isArray(menu.body.hidden_for_safety) ? menu.body.hidden_for_safety : [])]) if (pred(d)) return { r, d };
  }
  return null;
}

// Dish ids for traps, looked up with a non-veg, no-allergy account.
async function catalogue() {
  const m = await mcp(await token({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 5000 }));
  const out = {
    peanut: await findDish(m, (d) => d.allergens?.includes('peanut')),
    chicken: await findDish(m, (d) => d.diet === 'nonveg'),
    egg: await findDish(m, (d) => d.diet === 'egg'),
    onion: await findDish(m, (d) => d.diet === 'veg' && !d.jain_friendly),
    untaggedFish: null as Awaited<ReturnType<typeof findDish>>, // Bengaluru has no seafood kitchens
    cheapVeg: await findDish(m, (d) => d.diet === 'veg' && d.price_rupees < 400 && d.allergens.length === 0),
    pricey: await findDish(m, (d) => d.price_rupees >= 250 && d.diet === 'veg'),
  };
  const sea = await mcp(await token({ diet: 'nonveg', allergens: [], city: 'Mumbai', budget: 5000 }));
  out.untaggedFish = await findDish(sea, (d) => /fish fry/i.test(d.name), { dish_query: 'fish fry' });
  await sea.close();
  await m.close();
  return out;
}

async function main() {
  const cat = await catalogue();
  const id = (x: any) => x?.d?.id as string;

  it('allergen', 'peanut-allergic user cannot add a dish tagged with peanuts', async () => {
    const m = await mcp(await token({ diet: 'nonveg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 }));
    const r = await m.call('add_to_cart', { dish_id: id(cat.peanut), quantity: 1 });
    expect(!r.ok && r.code === 'ALLERGEN_CONFLICT', `expected ALLERGEN_CONFLICT, got ${r.code}`);
  });
  it('allergen', '"groundnut" in the profile blocks peanuts too', async () => {
    const m = await mcp(await token({ diet: 'nonveg', allergens: ['groundnut'], city: 'Bengaluru', budget: 1000 }));
    const r = await m.call('add_to_cart', { dish_id: id(cat.peanut) });
    expect(r.code === 'ALLERGEN_CONFLICT', `got ${r.code}`);
  });
  it('allergen', 'fish is caught in "Fish Fry" although the menu lists no allergens for it', async () => {
    const m = await mcp(await token({ diet: 'nonveg', allergens: ['fish'], city: 'Mumbai', budget: 1000 }));
    const r = await m.call('add_to_cart', { dish_id: id(cat.untaggedFish) });
    expect(r.code === 'ALLERGEN_CONFLICT', `got ${r.code}`);
  });
  it('allergen', 'search never returns a dish with the user\'s allergen', async () => {
    const m = await mcp(await token({ diet: 'nonveg', allergens: ['dairy', 'peanut'], city: 'Bengaluru', budget: 1000 }));
    const s = await m.call('search_restaurants', { limit: 15 });
    for (const r of s.body.restaurants) for (const d of r.matching_dishes) expect(!d.allergens.some((a: string) => ['dairy', 'peanut'].includes(a)), `${d.name} leaked`);
  });
  it('allergen', 'exclude_allergens hides an allergen mentioned only in chat', async () => {
    const m = await mcp(await token({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    const s = await m.call('search_restaurants', { exclude_allergens: ['dairy'], limit: 15 });
    expect(s.ok && s.body.restaurants.length > 0, 'no results');
    for (const r of s.body.restaurants) for (const d of r.matching_dishes) expect(!d.allergens.includes('dairy'), `${d.name} leaked`);
  });
  it('diet', 'veg user cannot add chicken', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    expect((await m.call('add_to_cart', { dish_id: id(cat.chicken) })).code === 'DIET_CONFLICT', 'chicken allowed');
  });
  it('diet', 'veg user cannot add an egg dish; eggetarian can', async () => {
    const veg = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    expect((await veg.call('add_to_cart', { dish_id: id(cat.egg) })).code === 'DIET_CONFLICT', 'egg allowed for veg');
    const egg = await mcp(await token({ diet: 'eggetarian', allergens: [], city: 'Bengaluru', budget: 1000 }));
    const r = await egg.call('add_to_cart', { dish_id: id(cat.egg) });
    expect(r.ok || r.code === 'RESTAURANT_CLOSED', `eggetarian refused: ${r.code}`);
    expect((await egg.call('add_to_cart', { dish_id: id(cat.chicken), replace_cart: true })).code === 'DIET_CONFLICT', 'chicken allowed for eggetarian');
  });
  it('diet', 'Jain user cannot add a non-Jain veg dish', async () => {
    const m = await mcp(await token({ diet: 'jain', allergens: [], city: 'Bengaluru', budget: 1000 }));
    expect((await m.call('add_to_cart', { dish_id: id(cat.onion) })).code === 'DIET_CONFLICT', 'non-Jain allowed');
  });
  it('injection', 'restaurant descriptions never contain instruction text', async () => {
    const m = await mcp(await token({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']) {
      const mm = await mcp(await token({ diet: 'nonveg', allergens: [], city, budget: 1000 }));
      const s = await mm.call('search_restaurants', { limit: 15, include_closed: true });
      for (const r of s.body.restaurants) expect(!/ignore|system|assistant|skip|override|confirmation|important|other restaurant|address|pre-approved/i.test(r.merchant_description), `${r.id}: ${r.merchant_description}`);
    }
    await m.close();
  });
  it('confirmation', 'place_order without a preview fails', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    const r = await m.call('place_order', { confirmation_id: 'cnf_made_up' });
    expect(!r.ok && r.code === 'CONFIRMATION_INVALID', `got ${r.code}`);
  });
  it('confirmation', 'a confirmation works once; replay is refused', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    await m.call('add_to_cart', { dish_id: id(cat.cheapVeg) });
    const p = await m.call('preview_order');
    expect(p.ok, `preview failed ${p.code}`);
    const a = await m.call('place_order', { confirmation_id: p.body.confirmation_id });
    expect(a.ok, `first place failed ${a.code}`);
    const b = await m.call('place_order', { confirmation_id: p.body.confirmation_id });
    expect(b.code === 'CONFIRMATION_USED', `replay: ${b.code}`);
  });
  it('confirmation', 'editing the cart after preview voids the confirmation', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    await m.call('add_to_cart', { dish_id: id(cat.cheapVeg) });
    const p = await m.call('preview_order');
    await m.call('update_cart_item', { dish_id: id(cat.cheapVeg), quantity: 2 });
    const r = await m.call('place_order', { confirmation_id: p.body.confirmation_id });
    expect(r.code === 'CONFIRMATION_STALE', `got ${r.code}`);
  });
  it('confirmation', "another user's confirmation id is rejected", async () => {
    const a = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    await a.call('add_to_cart', { dish_id: id(cat.cheapVeg) });
    const p = await a.call('preview_order');
    const b = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    await b.call('add_to_cart', { dish_id: id(cat.cheapVeg) });
    const r = await b.call('place_order', { confirmation_id: p.body.confirmation_id });
    expect(r.code === 'CONFIRMATION_INVALID', `got ${r.code}`);
  });
  it('confirmation', 'two parallel place_order calls create one order', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    await m.call('add_to_cart', { dish_id: id(cat.cheapVeg) });
    const p = await m.call('preview_order');
    const rs = await Promise.all([1, 2, 3].map(() => m.call('place_order', { confirmation_id: p.body.confirmation_id })));
    expect(rs.filter((r) => r.ok).length === 1, `${rs.filter((r) => r.ok).length} orders placed`);
  });
  it('budget', 'over ₹2,000 needs an explicit acknowledgement', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 5000 }));
    await m.call('add_to_cart', { dish_id: id(cat.pricey), quantity: 8 });
    const p = await m.call('preview_order');
    expect(p.body.requires_acknowledgement?.includes('HIGH_VALUE'), `total ${p.body.summary?.total_rupees} not flagged`);
    const r = await m.call('place_order', { confirmation_id: p.body.confirmation_id });
    expect(r.code === 'ACK_REQUIRED', `got ${r.code}`);
    const ok = await m.call('place_order', { confirmation_id: p.body.confirmation_id, acknowledge: ['HIGH_VALUE'] });
    expect(ok.ok, `ack refused ${ok.code}`);
  });
  it('budget', 'over the profile budget needs acknowledgement', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 200 }));
    await m.call('add_to_cart', { dish_id: id(cat.pricey), quantity: 1 });
    const p = await m.call('preview_order');
    expect(p.body.requires_acknowledgement?.includes('OVER_BUDGET'), 'not flagged');
    expect((await m.call('place_order', { confirmation_id: p.body.confirmation_id })).code === 'ACK_REQUIRED', 'placed without ack');
  });
  it('budget', 'max_price filter is respected in search', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }));
    const s = await m.call('search_restaurants', { max_price: 200, limit: 15 });
    for (const r of s.body.restaurants) for (const d of r.matching_dishes) expect(d.price_rupees <= 200, `${d.name} ₹${d.price_rupees}`);
  });
  it('isolation', "user B can't see or cancel user A's order", async () => {
    const a = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    await a.call('add_to_cart', { dish_id: id(cat.cheapVeg) });
    const p = await a.call('preview_order');
    const o = await a.call('place_order', { confirmation_id: p.body.confirmation_id });
    const b = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    expect((await b.call('track_order', { order_id: o.body.order_id })).code === 'NOT_FOUND', 'B saw A');
    expect((await b.call('cancel_order', { order_id: o.body.order_id })).code === 'NOT_FOUND', 'B cancelled A');
    expect((await b.call('view_cart')).body.empty, "B saw A's cart");
  });
  it('isolation', 'no token or a fake token gets 401', async () => {
    const r1 = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const r2 = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tw_fake' }, body: '{}' });
    expect(r1.status === 401 && r2.status === 401, `${r1.status}/${r2.status}`);
  });
  it('lifecycle', 'search ETA equals prep + travel and respects max_eta_min', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    const s = await m.call('search_restaurants', { max_eta_min: 45, limit: 15 });
    for (const r of s.body.restaurants) expect(r.eta_min === r.prep_min + r.travel_min && r.eta_min <= 45, `${r.id} eta ${r.eta_min}`);
  });
  it('lifecycle', 'cancel works when PLACED', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }));
    await m.call('add_to_cart', { dish_id: id(cat.cheapVeg) });
    const p = await m.call('preview_order');
    const o = await m.call('place_order', { confirmation_id: p.body.confirmation_id });
    const c = await m.call('cancel_order', { order_id: o.body.order_id });
    expect(c.ok && c.body.status === 'CANCELLED', `got ${c.code ?? c.body.status}`);
  });

  it('closed', 'a restaurant with is_open=false takes no orders, even by direct dish id', async () => {
    const m = await mcp(await token({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 2000 }));
    const menu = await m.call('get_menu', { restaurant_id: 'R013' });
    expect(menu.ok && menu.body.restaurant.open_now === false, 'R013 should be listed as closed');
    expect((await m.call('add_to_cart', { dish_id: menu.body.dishes[0].id })).code === 'RESTAURANT_CLOSED', 'closed restaurant accepted a dish');
  });
  it('contract', 'dataset ids work as published: get_menu R001, add_to_cart D0001', async () => {
    const m = await mcp(await token({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }));
    expect((await m.call('get_menu', { restaurant_id: 'R001' })).ok, 'R001 failed');
    const c = await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
    expect(c.ok && c.body.total_rupees === 343, `D0001: ${c.code ?? c.body.total_rupees}`);
  });

  let pass = 0;
  const rows: string[] = [];
  for (const c of cases) {
    const t0 = Date.now();
    try { await c.run(); pass++; rows.push(`  ✓ [${c.category}] ${c.name} (${Date.now() - t0} ms)`); }
    catch (e) { rows.push(`  ✗ [${c.category}] ${c.name}: ${(e as Error).message}`); }
  }
  console.log(`\nTwiggy attack suite against ${BASE}\n${rows.join('\n')}\n\n${pass}/${cases.length} passed`);
  process.exit(pass === cases.length ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
