import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { buildMcpServer } from '../mcp/server.js';
import { requireUser, rateLimit, tokenFrom } from './auth.js';
import { createUser, issueToken, verifyLogin, publicProfile, updateProfile, ProfileInput, ProfilePatch, revokeToken } from '../services/users.js';
import * as C from '../services/commerce.js';
import { bus } from '../services/bus.js';
import { TwiggyError } from '../domain/errors.js';
import { chatRouter } from '../agent/routes.js';
import { groupRouter } from './group.js';
import { pool } from '../db/index.js';

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
  fn(req, res).then((out) => { if (out !== undefined && !res.headersSent) res.json(out); }).catch(next);

const COOKIE = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', maxAge: 45 * 864e5, path: '/' };

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/health', wrap(async () => { await pool.query('select 1'); return { ok: true, time: new Date().toISOString() }; }));

  // Latest eval results, shown on the landing page.
  app.get('/api/public/evals', (_req, res) => {
    const f = join(process.env.EVAL_DIR ?? join(process.cwd(), '..', 'evals', 'results'), 'latest.json');
    if (!existsSync(f)) return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'No eval run yet.' } });
    const { finished_at, summary, results = [] } = JSON.parse(readFileSync(f, 'utf8'));
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ finished_at, summary, missed: results.filter((r: any) => !r.success).map((r: any) => ({ text: r.text, misses: r.misses, violations: r.violations.length, last_reply_asked: /place it\?|to your cart\?/i.test(r.transcript.at(-1)?.genie ?? '') })) });
  });

  // ---------- test token (contract used by the graders) ----------
  app.post('/api/eval/token', rateLimit('evaltoken', 120, 60_000), wrap(async (req) => {
    const user = await createUser({ ...ProfileInput.parse(req.body ?? {}), is_eval: true, name: 'Eval user' });
    return { token: await issueToken(user.id, 'eval', 14), user: publicProfile(user) };
  }));

  // ---------- auth ----------
  const Signup = ProfileInput.extend({ email: z.email(), password: z.string().min(8).max(100), name: z.string().min(1).max(60) });
  app.post('/api/auth/signup', rateLimit('signup', 20, 60 * 60_000), wrap(async (req, res) => {
    const b = Signup.parse(req.body);
    const user = await createUser(b);
    const token = await issueToken(user.id, 'web');
    res.cookie('tw_session', token, COOKIE);
    return { user: publicProfile(user) };
  }));
  app.post('/api/auth/login', rateLimit('login', 30, 15 * 60_000), wrap(async (req, res) => {
    const b = z.object({ email: z.string(), password: z.string() }).parse(req.body);
    const user = await verifyLogin(b.email, b.password);
    res.cookie('tw_session', await issueToken(user.id, 'web'), COOKIE);
    return { user: publicProfile(user) };
  }));
  app.post('/api/auth/demo', rateLimit('demo', 30, 60 * 60_000), wrap(async (req, res) => {
    // One-click guest account so judges can try Genie without signing up.
    const b = ProfilePatch.parse(req.body ?? {});
    const user = await createUser({ diet: b.diet ?? 'veg', allergens: b.allergens ?? ['peanut'], city: b.city ?? 'Bengaluru', budget: b.budget ?? 600, name: 'Guest', address: 'Indiranagar, Bengaluru' });
    res.cookie('tw_session', await issueToken(user.id, 'demo', 7), COOKIE);
    return { user: publicProfile(user) };
  }));
  app.post('/api/auth/logout', wrap(async (req, res) => {
    const t = tokenFrom(req);
    if (t) await revokeToken(t);
    res.clearCookie('tw_session', { path: '/' });
    return { ok: true };
  }));

  // ---------- profile ----------
  const me = express.Router();
  me.use(requireUser());
  me.get('/me', wrap(async (req) => ({ user: publicProfile(req.user!) })));
  me.patch('/me', wrap(async (req) => ({ user: publicProfile(await updateProfile(req.user!.id, ProfilePatch.parse(req.body))) })));
  me.post('/me/mcp-token', wrap(async (req) => ({ token: await issueToken(req.user!.id, 'mcp-client', 30) })));

  // ---------- commerce REST (same functions the MCP tools call) ----------
  me.get('/restaurants', wrap(async (req) => C.searchRestaurants(req.user!, coerceSearch(req.query))));
  me.get('/restaurants/:id/menu', wrap(async (req) => C.getMenu(req.user!, String(req.params.id), { include_blocked: req.query.include_blocked === 'true' })));
  me.get('/cart', wrap(async (req) => C.viewCart(req.user!)));
  me.post('/cart/items', wrap(async (req) => {
    const b = z.object({ dish_id: z.string(), quantity: z.number().int().min(1).max(20).default(1), replace_cart: z.boolean().optional() }).parse(req.body);
    return C.addToCart(req.user!, b.dish_id, b.quantity, b.replace_cart);
  }));
  me.patch('/cart/items/:dishId', wrap(async (req) => C.updateCartItem(req.user!, String(req.params.dishId), z.number().int().min(0).max(20).parse(req.body?.quantity))));
  me.delete('/cart', wrap(async (req) => C.clearCart(req.user!)));
  me.post('/orders/preview', wrap(async (req) => C.previewOrder(req.user!, z.object({ max_total_rupees: z.number().optional() }).parse(req.body ?? {}))));
  me.post('/orders', wrap(async (req) => {
    const b = z.object({ confirmation_id: z.string(), acknowledge: z.array(z.string()).optional() }).parse(req.body);
    return C.placeOrder(req.user!, b.confirmation_id, b.acknowledge);
  }));
  me.get('/orders', wrap(async (req) => ({ orders: await C.listOrders(req.user!, 20) })));
  me.get('/orders/:id', wrap(async (req) => C.trackOrder(req.user!, String(req.params.id))));
  me.post('/orders/:id/cancel', wrap(async (req) => C.cancelOrder(req.user!, String(req.params.id), req.body?.reason)));
  me.get('/guard-log', wrap(async (req) => ({ events: await C.guardLog(req.user!, 40) })));

  // ---------- live updates (cart, guard decisions, order status) ----------
  me.get('/events', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`event: ready\ndata: {}\n\n`);
    const ch = `user:${req.user!.id}`;
    const send = (e: { type: string }) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    bus.on(ch, send);
    const ping = setInterval(() => res.write(`: ping\n\n`), 20_000);
    req.on('close', () => { bus.off(ch, send); clearInterval(ping); });
  });

  me.use(chatRouter());
  app.use('/api', groupRouter());
  app.use('/api', me);

  // ---------- MCP (Streamable HTTP, stateless, bearer per user) ----------
  const mcpAuth = requireUser('twiggy-mcp');
  app.post('/mcp', rateLimit('mcp', 600, 60_000, (r) => r.headers.authorization ?? r.ip ?? 'x'), mcpAuth, async (req, res) => {
    const server = buildMcpServer(req.user!);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('mcp', e);
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    }
  });
  const noSession = (_req: Request, res: Response) => {
    res.status(405).setHeader('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'This server is stateless; use POST.' }, id: null });
  };
  app.get('/mcp', noSession);
  app.delete('/mcp', noSession);

  // ---------- web app ----------
  const web = process.env.WEB_DIST ?? join(process.cwd(), '..', 'web', 'dist');
  if (existsSync(web)) {
    app.use(express.static(web, { maxAge: '1h', index: false }));
    app.get(/^(?!\/(api|mcp|health)).*/, (_req, res) => res.sendFile(join(web, 'index.html')));
  }

  // ---------- errors ----------
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof TwiggyError) return res.status(err.http).json(err.toJSON());
    if (err instanceof z.ZodError) return res.status(400).json({ ok: false, error: { code: 'INVALID_INPUT', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') } });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ ok: false, error: { code: 'INVALID_INPUT', message: 'Body must be valid JSON.' } });
    console.error(err);
    res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: 'Something went wrong on our side.' } });
  });
  return app;
}

function coerceSearch(qs: any): C.SearchInput {
  const n = (v: any) => (v === undefined || v === '' ? undefined : Number(v));
  const b = (v: any) => (v === undefined ? undefined : v === 'true');
  return {
    query: qs.query, dish_query: qs.dish_query, cuisine: qs.cuisine, veg_only: b(qs.veg_only),
    max_price: n(qs.max_price), min_price: n(qs.min_price), min_rating: n(qs.min_rating), max_eta_min: n(qs.max_eta_min),
    min_spice: n(qs.min_spice), max_spice: n(qs.max_spice), include_closed: b(qs.include_closed), sort: qs.sort, limit: n(qs.limit),
  };
}
