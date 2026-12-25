export type Profile = { name: string; email?: string; diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg'; allergens: string[]; budget_rupees: number; city: string; address: string };

export class ApiError extends Error {
  status: number; code: string; body?: any;
  constructor(status: number, code: string, message: string, body?: any) { super(message); this.status = status; this.code = code; this.body = body; }
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...rest,
    headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? `Request failed (${res.status})`, body);
  return body as T;
}

export const inr = (n: number) => '₹' + n.toLocaleString('en-IN', Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const DIETS = [
  { id: 'veg', label: 'Vegetarian' },
  { id: 'jain', label: 'Jain' },
  { id: 'eggetarian', label: 'Eggetarian' },
  { id: 'nonveg', label: 'Non-veg' },
] as const;
export const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'egg', 'soy', 'sesame', 'fish', 'shellfish', 'mustard'];
export const allergenLabel = (a: string) => (a === 'peanut' ? 'peanuts' : a === 'tree_nut' ? 'tree nuts' : a);
export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
