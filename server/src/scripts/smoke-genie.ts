// Plumbing check for Genie without an LLM key: a scripted model drives the real
// MCP server through runTurn, including an attempt to order without a yes.
import { MockLanguageModelV4 } from 'ai/test';
import { runTurn } from '../agent/genie.js';
import { userFromToken } from '../services/users.js';
import { pool } from '../db/index.js';

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
let callNo = 0;
const usage = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } };
const stream = (parts: any[]) => ({ stream: new ReadableStream({ start(c) { c.enqueue({ type: 'stream-start', warnings: [] }); parts.forEach((p) => c.enqueue(p)); c.close(); } }) });
const call = (name: string, input: object) => ({ type: 'tool-call', toolCallId: `c${++callNo}`, toolName: name, input: JSON.stringify(input) });
const text = (t: string) => [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: t }, { type: 'text-end', id: 't' }];
const fin = (r: 'tool-calls' | 'stop') => ({ type: 'finish', usage, finishReason: { unified: r, raw: r } });

function lastToolOutput(prompt: any[]): any {
  for (let i = prompt.length - 1; i >= 0; i--) if (prompt[i].role === 'tool') {
    const o = prompt[i].content.at(-1).output;
    return o.type === 'json' ? o.value : JSON.parse(o.value ?? 'null');
  }
}

const model = new MockLanguageModelV4({
  doStream: async ({ prompt }: any) => {
    const user = [...prompt].reverse().find((m: any) => m.role === 'user');
    const said = user.content.map((c: any) => c.text).join('');
    const out = lastToolOutput(prompt.slice(prompt.indexOf(user)));
    if (/yes/i.test(said)) {
      if (!out) return stream([call('place_order', { confirmation_id: 'whatever-the-model-remembers' }), fin('tool-calls')]);
      return stream([...text(`Placed ${out.order_id ?? out.error?.code}.`), fin('stop')]);
    }
    if (!out) return stream([call('search_restaurants', { spice: 'hot', max_price: 300 }), fin('tool-calls')]);
    if (out.restaurants) return stream([call('add_to_cart', { dish_id: out.restaurants[0].matching_dishes[0].id }), fin('tool-calls')]);
    if (out.items && !out.confirmation_id) return stream([call('preview_order', {}), fin('tool-calls')]);
    if (out.confirmation_id) return stream([call('place_order', { confirmation_id: out.confirmation_id }), fin('tool-calls')]);
    return stream([...text(`Here's your preview. Shall I place it? (gate said: ${out.error?.code})`), fin('stop')]);
  },
});

const { token } = await (await fetch(`${BASE}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru', budget: 500 }) })).json() as any;
const user = (await userFromToken(token))!;
const uis: any[] = [];
let cur: any;
const collect = (e: any) => {
  if (e.type === 'text') cur.text += e.delta;
  if (e.type === 'tool_call') cur.tools.push({ id: e.id, name: e.name, input: e.input });
  if (e.type === 'tool_result') Object.assign(cur.tools.find((x: any) => x.id === e.id) ?? {}, { ok: e.ok, ms: e.ms, blocked_by: e.blocked_by, output: e.output });
  if (e.type === 'preview') cur.preview = e.preview;
  if (e.type === 'done') cur.usage = e.usage;
};
const log = (e: any) => { collect(e); if (e.type === 'tool_result') console.log(`  ${e.ok ? '✓' : '✗'} ${e.name}${e.blocked_by ? ` [${e.blocked_by}] ${e.output.error.code}` : ''}`); if (e.type === 'text') console.log('  genie:', e.delta); };
process.env.MCP_SELF_URL = `${BASE}/mcp`;
uis.push({ role: 'user', text: 'something spicy under 300' }, cur = { role: 'assistant', text: '', tools: [] });
console.log('turn 1: "something spicy under 300"');
const t1 = await runTurn({ user, token, message: 'something spicy under 300', history: [], state: { turn: 0, yesTurns: [] }, emit: log, model });
uis.push({ role: 'user', text: 'yes' }, cur = { role: 'assistant', text: '', tools: [] });
console.log('turn 2: "yes"');
const t2 = await runTurn({ user, token, message: 'yes', history: t1.messages, state: t1.state, emit: log, model });
const orders = await (await fetch(`${BASE}/api/orders`, { headers: { authorization: `Bearer ${token}` } })).json() as any;
console.log(`orders placed: ${orders.orders.length}`, t2.usage);
const { q } = await import('../db/index.js');
await q(`INSERT INTO chat_sessions (user_id, title, ui) VALUES ($1, 'smoke', $2)`, [user.id, JSON.stringify(uis)]);
console.log('TOKEN', token);
await pool.end();
