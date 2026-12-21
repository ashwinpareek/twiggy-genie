// Group orders: the host shares a link; friends add dishes from the same
// restaurant to the host's cart. Each friend's dishes are checked against the
// diet and allergens that friend declares; the host still previews and confirms.
import { Router, type Request, type Response, type NextFunction } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { one, q } from '../db/index.js';
import { requireUser, rateLimit } from './auth.js';
import * as C from '../services/commerce.js';
import { getUser, type User } from '../services/users.js';
import { expandUserAllergens } from '../domain/food.js';
import { TwiggyError } from '../domain/errors.js';

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
  fn(req, res).then((out) => res.json(out)).catch(next);

async function openGroup(code: string) {
  const g = await one<{ code: string; host_id: string; restaurant_id: string; expires_at: Date; closed_at: Date | null }>(
    'SELECT * FROM groups WHERE code=$1', [code.toUpperCase()]);
  if (!g || g.closed_at || new Date(g.expires_at) < new Date()) throw new TwiggyError('NOT_FOUND', 'This group link has expired or does not exist.', undefined, {}, 404);
  return { g, host: await getUser(g.host_id) };
}

const Friend = z.object({
  name: z.string().trim().min(1).max(30),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string().max(30)).max(10).default([]),
});

export function groupRouter() {
  const r = Router();

  r.post('/group', requireUser(), wrap(async (req) => {
    const { restaurant_id } = z.object({ restaurant_id: z.string() }).parse(req.body);
    await C.getMenu(req.user!, restaurant_id); // 404s on a bad id
    const code = randomBytes(4).toString('hex').toUpperCase();
    await q(`UPDATE groups SET closed_at=now() WHERE host_id=$1 AND closed_at IS NULL`, [req.user!.id]);
    await q(`INSERT INTO groups (code,host_id,restaurant_id,expires_at) VALUES ($1,$2,$3, now() + interval '6 hours')`, [code, req.user!.id, restaurant_id]);
    return { code, path: `/g/${code}` };
  }));

  r.get('/group/:code', rateLimit('group', 120, 60_000), wrap(async (req) => {
    const { g, host } = await openGroup(String(req.params.code));
    const friend = Friend.partial().parse({ diet: req.query.diet, allergens: req.query.allergens ? String(req.query.allergens).split(',') : [] });
    const viewer = { ...host, diet: friend.diet ?? 'nonveg', allergens: expandUserAllergens(friend.allergens ?? []) } as User;
    const [menu, cart] = await Promise.all([C.getMenu(viewer, g.restaurant_id), C.viewCart(host)]);
    return { code: g.code, host: host.name, expires_at: g.expires_at, restaurant: menu.restaurant, dishes: menu.dishes, hidden_for_you: menu.hidden_for_safety, cart };
  }));

  r.post('/group/:code/items', rateLimit('groupadd', 40, 60_000), wrap(async (req) => {
    const { g, host } = await openGroup(String(req.params.code));
    const b = Friend.extend({ dish_id: z.string(), quantity: z.number().int().min(1).max(10).default(1) }).parse(req.body);
    const dish = await one<{ restaurant_id: string }>('SELECT restaurant_id FROM dishes WHERE id=$1', [b.dish_id]);
    if (dish?.restaurant_id !== g.restaurant_id) throw new TwiggyError('CART_RESTAURANT_MISMATCH', 'This group is ordering from a different restaurant.');
    const actor = { user: { ...host, diet: b.diet, allergens: expandUserAllergens(b.allergens) } as User, label: b.name };
    return C.addToCart(host, b.dish_id, b.quantity, false, actor);
  }));

  return r;
}
