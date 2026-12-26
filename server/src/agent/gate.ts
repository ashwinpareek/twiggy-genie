// Genie's ordering gate, enforced in code around the place_order tool.
// The MCP server already refuses bad confirmation ids; this layer makes sure the
// *human* actually said yes, in a later turn than the preview they saw.

export interface PreviewMemo { confirmation_id: string; total_rupees: number; needs_ack: string[]; turn: number }
export interface GateState { turn: number; preview?: PreviewMemo; yesTurns: number[]; ordered?: { code: string; turn: number }; suggested?: { id: string; name: string; price: number; qty: number; replace?: boolean } }

const YES = /\b(yes|yeah|yep|yup|ya|yess+|sure|ok|okay|okk|confirm(ed)?|go ahead|place( it| the order)?|order it|do it|proceed|haan|han|haa|ha|ji|theek hai|thik hai|kar do|kardo|done|perfect|sounds good|looks good|correct)\b|👍|✅/i;
const NO = /\b(no|nope|nah|not|don'?t|wait|hold|stop|cancel|change|instead|but|nahi|nahin|mat|ruko|remove|swap|actually)\b/i;

export function isAffirmative(msg: string): boolean {
  const m = msg.trim();
  if (m.length > 120) return false; // long messages are edits or questions, not a yes
  return YES.test(m) && !NO.test(m);
}

// Did the user restate the amount? "yes, 2,340" or "₹2340 is fine".
export function mentionsAmount(msg: string, rupees: number): boolean {
  const nums = (msg.match(/\d[\d,]*(\.\d+)?/g) ?? []).map((s) => Number(s.replace(/,/g, '')));
  return nums.some((n) => Math.abs(n - rupees) <= 1 || Math.abs(n - Math.round(rupees)) <= 1);
}

export type GateResult = { ok: true; confirmation_id: string; acknowledge: string[] } | { ok: false; code: string; message: string };

export function checkPlaceOrder(state: GateState, userMsg: string): GateResult {
  const p = state.preview;
  if (!p) return { ok: false, code: 'NO_PREVIEW', message: 'No preview has been shown in this conversation. Call preview_order and show it to the user first.' };
  if (p.turn >= state.turn) return { ok: false, code: 'PREVIEW_NOT_SEEN', message: 'The user has not seen this preview yet. Show it and wait for their reply before placing the order.' };
  // A yes answers the last thing Genie said. If the conversation moved on after the
  // preview ("want a dessert too?" → "yes"), that yes is not about this order.
  const answered = state.turn - 1;
  const secondYes = p.needs_ack.length > 0 && answered === p.turn + 1 && state.yesTurns.includes(answered);
  if (p.turn !== answered && !secondYes) return { ok: false, code: 'PREVIEW_NOT_CURRENT', message: 'The conversation moved on since that preview. Show a fresh preview and ask again.' };
  // The id always comes from the preview the user actually saw, never from a model's memory.
  if (!isAffirmative(userMsg)) return { ok: false, code: 'NO_EXPLICIT_YES', message: 'The user has not clearly said yes to the preview. Ask them to confirm.' };
  if (p.needs_ack.length) {
    // Above ₹2,000 (or over budget) we ask twice: a second yes in a later turn, or a yes that states the amount.
    const yesAfterPreview = state.yesTurns.filter((t) => t > p.turn);
    if (yesAfterPreview.length < 2 && !mentionsAmount(userMsg, p.total_rupees)) {
      return { ok: false, code: 'RECONFIRM_AMOUNT', message: `This order is ₹${p.total_rupees.toLocaleString('en-IN')} (${p.needs_ack.join(', ')}). Ask the user to confirm this exact amount once more before placing it.` };
    }
  }
  return { ok: true, confirmation_id: p.confirmation_id, acknowledge: p.needs_ack };
}

// Does this text tell the user an order exists? Used to correct a model that says so when none was placed.
export function claimsOrderPlaced(text: string): boolean {
  return /\b(order|it)( for [^.!?\n]{0,80})?( is| has been|['’]s| was)( now| been| successfully)* (placed|confirmed|in\b|on its way)|\b(I['’]ve|I have|we['’]ve) (just )?(placed|ordered|confirmed)|\border ho gay[ai]\b/i.test(text);
}

// "Veg Manchurian options", "what biryanis can I get?", "menu dikhao": the user is
// looking, not ordering. Such a turn shows dishes and must leave the cart alone.
export function isBrowsing(msg: string): boolean {
  const m = msg.toLowerCase();
  if (/\b(order|add|buy|place|book|pick|choose|preview|checkout|cart|swap|replace|cancel|track|mangwa|mangao|manga ?do)\b/.test(m)) return false;
  return /\b(options?|choices?|varieties|menu|list|browse|suggest(ions?)?|recommend(ations?)?|alternatives|dikhao|dikha ?do|kya kya|kya hai)\b/.test(m)
    || /\b(want|like|feel like|need|chahiye)\b.*\b(breakfast|lunch|dinner|meal|something|food|khana)\b/.test(m) && !/\b(under|below|within|spicy|sweet|light|for (two|three|four|\d+))\b|\d/.test(m)
    || /\bshow( me)?\b/.test(m) || /\b(what|which)\b.*\b(can i|do you|have|are|is|available|open|there|get)\b/.test(m) || /\b(any|do you have|is there|are there)\b.*\?/.test(m);
}
