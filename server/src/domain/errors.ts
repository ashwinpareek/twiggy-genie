// Every refusal has a stable machine-readable code, a human message, and a hint
// telling the calling agent what to do next.

export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'ALLERGEN_CONFLICT'
  | 'DIET_CONFLICT'
  | 'RESTAURANT_CLOSED'
  | 'DISH_UNAVAILABLE'
  | 'OUT_OF_DELIVERY_RANGE'
  | 'CART_RESTAURANT_MISMATCH'
  | 'CART_EMPTY'
  | 'CONFIRMATION_REQUIRED'
  | 'CONFIRMATION_INVALID'
  | 'CONFIRMATION_EXPIRED'
  | 'CONFIRMATION_USED'
  | 'CONFIRMATION_STALE'
  | 'ACK_REQUIRED'
  | 'CANCEL_NOT_ALLOWED'
  | 'RATE_LIMITED';

export class TwiggyError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public hint?: string,
    public details: Record<string, unknown> = {},
    public http = 400,
  ) {
    super(message);
  }
  toJSON() {
    return { ok: false, error: { code: this.code, message: this.message, hint: this.hint, ...this.details } };
  }
}

export const rupees = (paise: number) => Math.round(paise) / 100;
export const fmtINR = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
