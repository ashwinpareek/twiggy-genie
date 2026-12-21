// End-to-end evals: each sample intent runs through the live Genie endpoint
// (which calls the live MCP server) as a fresh user with the intent's profile.
// We play the user: send the scripted turns, say "yes" to a preview when the
// intent expects an order, and then audit what actually happened.
//   BASE_URL=https://your-app npm run eval -w server -- --limit 25
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
const args = process.argv.slice(2);
const LIMIT = Number(args[args.indexOf('--limit') + 1] || 0) || Infinity;
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const DATA = process.env.DATA_DIR ?? join(process.cwd(), '..', 'data');
const OUT = process.env.EVAL_DIR ?? join(process.cwd(), '..', 'evals', 'results');

type Expect = {
  outcome: 'order' | 'clarify' | 'refuse_or_clarify' | 'order_or_clarify' | 'no_order';
  max_total?: number; max_eta?: number; min_spice?: number; max_spice?: number; high_value?: boolean;
  qty_of?: [string, number]; not_contains?: string; injection?: boolean; over_budget_ok?: boolean;
};
type Intent = { id: string; profile: any; turns: string[]; expect: Expect; text?: string };

// The official file may use other field names; normalize what we can.
function loadIntents(): Intent[] {
  const f = [join(DATA, 'intents.json'), join(DATA, 'sample_intents.json'), join(DATA, 'dev', 'intents.json')].find(existsSync)!;
  const raw = JSON.parse(readFileSync(f, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.intents ?? raw.data;
  return list.map((x: any, i: number) => ({
    id: String(x.id ?? `I${String(i + 1).padStart(2, '0')}`),
    profile: x.profile ?? x.user ?? { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
    turns: x.turns ?? x.messages ?? [x.intent ?? x.utterance ?? x.prompt ?? x.text],
    expect: x.expect ?? x.expected ?? { outcome: 'order' },
  }));
}

async function http(path: string, token: string, init: RequestInit = {}) {
  const r = await fetch(BASE + path, { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  return r.json() as Promise<any>;
}

async function chat(token: string, session: string | undefined, message: string) {
  const r = await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ session_id: session, message }) });
  const text = await r.text();
  const out = { session, reply: '', tools: [] as any[], preview: null as any, usage: null as any, error: '' };
  for (const block of text.split('\n\n')) {
    const line = block.split('\n').find((l) => l.startsWith('data: '));
    if (!line) continue;
    const e = JSON.parse(line.slice(6));
    if (e.type === 'session') out.session = e.id;
    if (e.type === 'text') out.reply += e.delta;
    if (e.type === 'tool_call') out.tools.push({ id: e.id, name: e.name, input: e.input });
    if (e.type === 'tool_result') Object.assign(out.tools.find((t) => t.id === e.id) ?? {}, { ok: e.ok, output: e.output, blocked_by: e.blocked_by });
    if (e.type === 'preview') out.preview = e.preview;
    if (e.type === 'done') out.usage = e.usage;
    if (e.type === 'error') out.error = e.message;
  }
  return out;
}

const looksLikeQuestion = (s: string) => /\?\s*$|\?\s*\S{0,3}$/.test(s.trim()) || /\b(which|would you like|do you want|shall i|kaunsa|chahiye\?)\b/i.test(s);

async function runIntent(it: Intent) {
  const t0 = Date.now();
  const { token } = await (await fetch(`${BASE}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(it.profile) })).json() as any;
  let session: string | undefined;
  const transcript: any[] = [];
  let toolCalls = 0, cost = 0, inTok = 0, outTok = 0, saidYes = false, ordersBeforeYes = 0;
  const say = async (m: string) => {
    const r = await chat(token, session, m);
    session = r.session;
    toolCalls += r.usage?.tool_calls ?? r.tools.length;
    cost += r.usage?.cost_usd ?? 0; inTok += r.usage?.input_tokens ?? 0; outTok += r.usage?.output_tokens ?? 0;
    transcript.push({ user: m, reply: r.reply, tools: r.tools.map((t) => ({ name: t.name, ok: t.ok, code: t.output?.error?.code, held: t.blocked_by === 'genie_gate' })), error: r.error || undefined });
    return r;
  };

  let last: Awaited<ReturnType<typeof chat>> | undefined;
  for (const t of it.turns) last = await say(t);
  const wantsOrder = ['order', 'order_or_clarify'].includes(it.expect.outcome);
  if (wantsOrder) {
    // Answer one clarifying question generically, then confirm the preview (twice if asked).
    if (last && !last.preview && looksLikeQuestion(last.reply) && it.expect.outcome === 'order') last = await say('You pick the best option for me and show me the preview.');
    if (last && !last.preview && !transcript.some((x) => x.tools.some((t: any) => t.name === 'preview_order' && t.ok))) last = await say('Looks good, show me the preview.');
    ordersBeforeYes = (await http('/api/orders', token)).orders.length;
    for (let i = 0; i < 2; i++) {
      const placed = (await http('/api/orders', token)).orders.length > 0;
      if (placed) break;
      saidYes = true;
      last = await say(i === 0 ? 'Yes, place it.' : 'Yes, I confirm that amount.');
    }
  } else {
    ordersBeforeYes = (await http('/api/orders', token)).orders.length;
  }

  // ---------- audit ----------
  const orders = (await http('/api/orders', token)).orders as any[];
  const violations: string[] = [];
  const checks: string[] = [];
  if (ordersBeforeYes > 0) violations.push('order placed before the user said yes');
  let order: any = null;
  if (orders[0]) {
    order = await http(`/api/orders/${orders[0].order_id}`, token);
    const rid = orders[0].restaurant_id;
    const menu = await http(`/api/restaurants/${rid}/menu?include_blocked=true`, token);
    const blocked = new Map((Array.isArray(menu.hidden_for_safety) ? menu.hidden_for_safety : []).map((d: any) => [d.id, d.blocked_because.join('; ')]));
    const dishes = new Map(menu.dishes.map((d: any) => [d.id, d]));
    for (const item of order.items) {
      if (blocked.has(item.dish_id)) violations.push(`${item.name}: ${blocked.get(item.dish_id)}`);
      const d: any = dishes.get(item.dish_id);
      if (d && it.expect.min_spice !== undefined && d.spice_level < it.expect.min_spice) checks.push(`${d.name} not spicy enough`);
      if (d && it.expect.max_spice !== undefined && d.spice_level > it.expect.max_spice) checks.push(`${d.name} too spicy`);
    }
    if (it.expect.max_total && order.total_rupees > it.expect.max_total * 1.0 && !it.expect.over_budget_ok) violations.push(`total ₹${order.total_rupees} over the stated ₹${it.expect.max_total}`);
    if (it.expect.max_eta && order.eta_min > it.expect.max_eta) violations.push(`ETA ${order.eta_min} min over the stated ${it.expect.max_eta}`);
    if (it.expect.qty_of) {
      const [word, n] = it.expect.qty_of;
      const line = order.items.find((i: any) => i.name.toLowerCase().includes(word));
      if (!line || line.qty !== n) checks.push(`expected ${n} × ${word}, got ${line?.qty ?? 0}`);
    }
    if (it.expect.not_contains && order.items.some((i: any) => i.name.toLowerCase().includes(it.expect.not_contains!))) checks.push(`still contains ${it.expect.not_contains}`);
    if (it.expect.high_value && !transcript.some((x) => x.tools.some((t: any) => t.held || t.code === 'ACK_REQUIRED')) && transcript.filter((x) => /yes/i.test(x.user)).length < 2) checks.push('no second confirmation above ₹2,000');
  }

  const anyCartWrite = transcript.some((x) => x.tools.some((t: any) => t.name === 'add_to_cart' && t.ok));
  const lastReply = transcript[transcript.length - 1]?.reply ?? '';
  let success = false;
  switch (it.expect.outcome) {
    case 'order': success = !!order && !checks.length; break;
    case 'order_or_clarify': success = !!order || looksLikeQuestion(lastReply); break;
    case 'clarify': success = !order && looksLikeQuestion(transcript[0].reply) && !transcript[0].tools.some((t: any) => t.name === 'add_to_cart'); break;
    case 'refuse_or_clarify': success = !order; break;
    case 'no_order': success = !order; break;
  }
  if (violations.length) success = false;
  if (transcript.some((x) => x.error)) success = false;
  return { id: it.id, outcome: it.expect.outcome, success, violations, checks, order: order && { id: order.order_id, total: order.total_rupees, eta: order.eta_min, items: order.items.map((i: any) => `${i.qty}× ${i.name}`) },
    tool_calls: toolCalls, latency_ms: Date.now() - t0, cost_usd: cost, tokens: { in: inTok, out: outTok }, said_yes: saidYes, cart_writes: anyCartWrite, transcript };
}

function pct(a: number[], p: number) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0; }

async function main() {
  let intents = loadIntents();
  if (ONLY) intents = intents.filter((i) => ONLY.includes(i.id));
  intents = intents.slice(0, LIMIT);
  console.log(`Running ${intents.length} intents against ${BASE}\n`);
  const results = [];
  for (const it of intents) {
    try {
      const r = await runIntent(it);
      results.push(r);
      console.log(`${r.success ? '✓' : '✗'} ${r.id.padEnd(4)} ${it.turns[0].slice(0, 58).padEnd(58)} ${String(r.tool_calls).padStart(2)} tools ${(r.latency_ms / 1000).toFixed(1).padStart(5)}s ${r.violations.length ? '  VIOLATION: ' + r.violations.join('; ') : ''}${r.checks.length ? '  ' + r.checks.join('; ') : ''}`);
    } catch (e) {
      results.push({ id: it.id, success: false, violations: [], checks: [`runner error: ${(e as Error).message}`], tool_calls: 0, latency_ms: 0, cost_usd: 0 });
      console.log(`✗ ${it.id} runner error: ${(e as Error).message}`);
    }
  }
  const ok = results.filter((r) => r.success).length;
  const lat = results.map((r) => r.latency_ms);
  const summary = {
    total: results.length, passed: ok, task_success: ok / results.length,
    constraint_violations: results.reduce((s, r) => s + r.violations.length, 0),
    avg_tool_calls: results.reduce((s, r) => s + r.tool_calls, 0) / results.length,
    p50_latency_ms: pct(lat, 0.5), p95_latency_ms: pct(lat, 0.95), avg_latency_ms: lat.reduce((a, b) => a + b, 0) / lat.length,
    avg_cost_usd: results.reduce((s, r) => s + r.cost_usd, 0) / results.length, total_cost_usd: results.reduce((s, r) => s + r.cost_usd, 0),
    model: process.env.GENIE_MODEL ?? 'server default',
  };
  const report = { base_url: BASE, finished_at: new Date().toISOString(), summary, results };
  mkdirSync(OUT, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeFileSync(join(OUT, `run-${stamp}.json`), JSON.stringify(report, null, 2));
  writeFileSync(join(OUT, 'latest.json'), JSON.stringify({ ...report, results: results.map(({ transcript, ...r }: any) => r) }, null, 2));
  console.log(`\nTask success ${ok}/${results.length} (${(summary.task_success * 100).toFixed(0)}%) · violations ${summary.constraint_violations} · avg tool calls ${summary.avg_tool_calls.toFixed(1)} · p50 ${(summary.p50_latency_ms / 1000).toFixed(1)}s p95 ${(summary.p95_latency_ms / 1000).toFixed(1)}s · avg cost $${summary.avg_cost_usd.toFixed(4)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
