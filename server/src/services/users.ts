import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { one, q } from '../db/index.js';
import { CITY_CENTERS, canonicalCity } from '../domain/geo.js';
import { expandUserAllergens, type Diet } from '../domain/food.js';
import { TwiggyError } from '../domain/errors.js';

export interface User {
  id: string; email: string; name: string; diet: Diet; allergens: string[]; budget_paise: number;
  city: string; address: string; lat: number; lng: number; is_eval: boolean;
}

// For PATCH: same fields, no defaults, all optional (defaults would overwrite real values).
export const ProfilePatch = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string().max(40)).max(20),
  city: z.string().min(2).max(40),
  budget: z.number().positive().max(100000),
  name: z.string().max(60),
  address: z.string().max(200),
}).partial();

export const ProfileInput = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.string().max(40)).max(20).default([]),
  city: z.string().min(2).default('Bengaluru'),
  // No budget given → only the ₹2,000 re-ask applies, not an invented limit.
  budget: z.number().positive().max(100000).default(2000),
  name: z.string().max(60).optional(),
  address: z.string().max(200).optional(),
});

// Canonical allergens, plus any custom ones (e.g. "mushroom") kept as typed.
export function storeAllergens(list: string[]): string[] {
  const known: string[] = expandUserAllergens(list);
  const custom = list.filter((a) => !expandUserAllergens([a]).length).map((a) => a.trim().toLowerCase()).filter(Boolean);
  return [...new Set([...known, ...custom])];
}

const hash = (t: string) => createHash('sha256').update(t).digest('hex');

function locate(city: string): [number, number] {
  return CITY_CENTERS[canonicalCity(city)] ?? CITY_CENTERS.bengaluru;
}

export async function createUser(input: z.input<typeof ProfileInput> & { email?: string; password?: string; is_eval?: boolean }): Promise<User> {
  const p = ProfileInput.parse(input);
  const [lat, lng] = locate(p.city);
  const email = (input.email ?? `eval-${randomBytes(6).toString('hex')}@twiggy.test`).toLowerCase();
  const pw = input.password ? await bcrypt.hash(input.password, 10) : null;
  try {
    return (await one<User>(
      `INSERT INTO users (email,password_hash,name,diet,allergens,budget_paise,city,address,lat,lng,is_eval)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [email, pw, p.name ?? 'Twiggy user', p.diet, storeAllergens(p.allergens),
        Math.round(p.budget * 100), p.city, p.address ?? `${p.city} city centre`, lat, lng, !!input.is_eval],
    ))!;
  } catch (e: any) {
    if (e.code === '23505') throw new TwiggyError('INVALID_INPUT', 'An account with this email already exists.', undefined, {}, 409);
    throw e;
  }
}

export async function updateProfile(userId: string, patch: z.infer<typeof ProfilePatch>): Promise<User> {
  const cur = await getUser(userId);
  const p = ProfileInput.parse({
    diet: patch.diet ?? cur.diet, allergens: patch.allergens ?? cur.allergens, city: patch.city ?? cur.city,
    budget: patch.budget ?? cur.budget_paise / 100, name: patch.name ?? cur.name, address: patch.address ?? cur.address,
  });
  const [lat, lng] = patch.city ? locate(p.city) : [cur.lat, cur.lng];
  return (await one<User>(
    `UPDATE users SET diet=$2, allergens=$3, budget_paise=$4, city=$5, address=$6, name=$7, lat=$8, lng=$9 WHERE id=$1 RETURNING *`,
    [userId, p.diet, storeAllergens(p.allergens),
      Math.round(p.budget * 100), p.city, p.address ?? cur.address, p.name ?? cur.name, lat, lng],
  ))!;
}

export async function getUser(id: string): Promise<User> {
  const u = await one<User>('SELECT * FROM users WHERE id=$1', [id]);
  if (!u) throw new TwiggyError('UNAUTHORIZED', 'User not found.', undefined, {}, 401);
  return u;
}

export async function verifyLogin(email: string, password: string): Promise<User> {
  const u = await one<User & { password_hash: string | null }>('SELECT * FROM users WHERE email=$1', [email.toLowerCase()]);
  if (!u?.password_hash || !(await bcrypt.compare(password, u.password_hash))) {
    throw new TwiggyError('UNAUTHORIZED', 'Wrong email or password.', undefined, {}, 401);
  }
  return u;
}

// Opaque bearer token: "tw_" + 32 random bytes. Only its SHA-256 is stored,
// so a leaked database can't be replayed against /mcp.
export async function issueToken(userId: string, label: string, days = 45): Promise<string> {
  const token = 'tw_' + randomBytes(32).toString('base64url');
  await q(`INSERT INTO api_tokens (token_hash,user_id,label,expires_at) VALUES ($1,$2,$3, now() + ($4 || ' days')::interval)`,
    [hash(token), userId, label, String(days)]);
  return token;
}

export async function userFromToken(token: string | undefined): Promise<User | null> {
  if (!token || !token.startsWith('tw_')) return null;
  return (await one<User>(
    `SELECT u.* FROM api_tokens t JOIN users u ON u.id=t.user_id
     WHERE t.token_hash=$1 AND t.revoked_at IS NULL AND t.expires_at > now()`, [hash(token)],
  )) ?? null;
}

export async function revokeToken(token: string) {
  await q('UPDATE api_tokens SET revoked_at=now() WHERE token_hash=$1', [hash(token)]);
}

export function publicProfile(u: User) {
  return {
    name: u.name, email: u.is_eval ? undefined : u.email, diet: u.diet, allergens: u.allergens,
    budget_rupees: u.budget_paise / 100, city: u.city, address: u.address,
  };
}
