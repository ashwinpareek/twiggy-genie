import type { Request, Response, NextFunction } from 'express';
import { userFromToken, type User } from '../services/users.js';

declare global {
  namespace Express {
    interface Request { user?: User; token?: string }
  }
}

export function tokenFrom(req: Request): string | undefined {
  const h = req.headers.authorization;
  if (h?.toLowerCase().startsWith('bearer ')) return h.slice(7).trim();
  return req.cookies?.tw_session;
}

export function requireUser(realm = 'twiggy') {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = tokenFrom(req);
      const user = await userFromToken(token);
      if (!user) {
        res.setHeader('WWW-Authenticate', `Bearer realm="${realm}", error="invalid_token", error_description="Get a token from POST /api/eval/token or by signing in"`);
        res.status(401).json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Missing or invalid bearer token.' } });
        return;
      }
      req.user = user;
      req.token = token;
      next();
    } catch (e) { next(e); }
  };
}

// Small fixed-window limiter, per key. Enough to stop a runaway client.
const hits = new Map<string, { n: number; reset: number }>();
export function rateLimit(name: string, max: number, windowMs: number, key: (r: Request) => string = (r) => r.ip ?? 'x') {
  return (req: Request, res: Response, next: NextFunction) => {
    const k = `${name}:${key(req)}`;
    const now = Date.now();
    const h = hits.get(k);
    if (!h || h.reset < now) hits.set(k, { n: 1, reset: now + windowMs });
    else if (++h.n > max) {
      res.setHeader('Retry-After', Math.ceil((h.reset - now) / 1000));
      res.status(429).json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many requests. Slow down a little.' } });
      return;
    }
    next();
  };
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, 60_000).unref();
