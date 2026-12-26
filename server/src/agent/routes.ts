import express, { Router } from 'express';
import { z } from 'zod';
import { one, q } from '../db/index.js';
import { runTurn, trimHistory, type GenieEvent } from './genie.js';
import { rateLimit } from '../http/auth.js';
import { timeOfDay, weatherFor, suggestionHint, memoryFor } from './context.js';

export function chatRouter() {
  const r = Router();

  r.get('/chat/sessions', async (req, res, next) => {
    try {
      res.json({ sessions: await q('SELECT id, title, updated_at FROM chat_sessions WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 20', [req.user!.id]) });
    } catch (e) { next(e); }
  });

  r.get('/chat/sessions/:id', async (req, res, next) => {
    try {
      const s = await one('SELECT id, title, ui, updated_at FROM chat_sessions WHERE id=$1 AND user_id=$2', [req.params.id, req.user!.id]);
      if (!s) return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'No such chat.' } });
      res.json(s);
    } catch (e) { next(e); }
  });

  // Starter chips: time of day, weather and the user's usual.
  r.get('/chat/suggestions', async (req, res, next) => {
    try {
      const tod = timeOfDay();
      const [w, mem] = await Promise.all([weatherFor(req.user!.city), memoryFor(req.user!)]);
      const chips: string[] = [];
      if (mem) chips.push(`My usual from ${mem.usual.restaurant}`);
      const bySlot: Record<string, string[]> = {
        breakfast: ['A quick South Indian breakfast under ₹200', 'Something light that arrives in 25 minutes'],
        lunch: ['A filling veg thali-style lunch under ₹300', 'Biryani that arrives in 35 minutes'],
        'evening snacks': ['Chai-time snacks under ₹150', 'Something spicy and crispy'],
        dinner: ['Something spicy under ₹300 that arrives in 30 minutes', 'Paneer dinner for two'],
        'late night': ['What’s open right now for a late-night bite?', 'Comfort food under ₹250'],
      };
      chips.push(...bySlot[tod.slot]);
      if (w?.rain) chips.push('It’s raining, soup and pakoras?');
      else if (w?.label === 'hot') chips.push('Something cool for this heat');
      chips.push('kuch teekha chahiye, 300 ke andar');
      res.json({ slot: tod.slot, weather: w, hint: suggestionHint(tod.slot, w), chips: chips.slice(0, 5), usual: mem?.usual ?? null });
    } catch (e) { next(e); }
  });

  // Voice input for browsers without speech recognition. The clip is not stored.
  r.post('/transcribe', rateLimit('transcribe', 10, 60_000, (req) => req.user!.id), express.raw({ type: ['audio/*', 'video/*'], limit: '3mb' }), async (req, res) => {
    const fail = (status: number, message: string) => res.status(status).json({ ok: false, error: { code: 'TRANSCRIBE_FAILED', message } });
    if (!process.env.GROQ_API_KEY) return fail(503, 'Voice input is not set up on this server. Please type instead.');
    if (!Buffer.isBuffer(req.body) || req.body.length < 1000) return fail(400, 'I didn’t hear anything. Tap the mic and speak.');
    const type = (req.headers['content-type'] ?? 'audio/webm').split(';')[0];
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(req.body)], { type }), `clip.${/mp4/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : /wav/.test(type) ? 'wav' : 'webm'}`);
    form.append('model', 'whisper-large-v3-turbo');
    form.append('language', 'en'); // Hinglish comes back in Latin letters
    form.append('prompt', 'Food order in English or Hinglish: paneer, biryani, dosa, teekha, 300 ke andar.');
    try {
      const out = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` }, body: form, signal: AbortSignal.timeout(20_000) });
      if (!out.ok) { console.warn('transcribe', out.status, (await out.text()).slice(0, 160)); return fail(502, out.status === 429 ? 'Voice input is busy right now. Please type instead.' : 'I couldn’t transcribe that. Please type instead.'); }
      res.json({ text: String(((await out.json()) as any).text ?? '').trim() });
    } catch { fail(502, 'I couldn’t transcribe that. Please type instead.'); }
  });

  r.post('/chat', rateLimit('chat', 40, 60_000, (req) => req.user!.id), async (req, res, next) => {
    let body;
    try { body = z.object({ session_id: z.uuid().optional(), message: z.string().trim().min(1).max(1000) }).parse(req.body); } catch (e) { return next(e); }
    const user = req.user!;
    let s = body.session_id ? await one<any>('SELECT * FROM chat_sessions WHERE id=$1 AND user_id=$2', [body.session_id, user.id]) : undefined;
    if (!s) s = await one<any>(`INSERT INTO chat_sessions (user_id, title) VALUES ($1,$2) RETURNING *`, [user.id, body.message.slice(0, 60)]);

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const send = (e: GenieEvent | { type: 'session'; id: string }) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    send({ type: 'session', id: s.id });

    const ac = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ac.abort(); });

    // Collected for the transcript the UI reloads later.
    const ui = { role: 'assistant', text: '', tools: [] as any[], preview: null as any, usage: null as any };
    try {
      const out = await runTurn({
        user, token: req.token!, message: body.message, history: trimHistory(s.messages), state: s.state, signal: ac.signal,
        emit: (e) => {
          if (e.type === 'text') ui.text += e.delta;
          if (e.type === 'tool_call') ui.tools.push({ id: e.id, name: e.name, input: e.input });
          if (e.type === 'tool_result') Object.assign(ui.tools.find((x) => x.id === e.id) ?? {}, { ok: e.ok, ms: e.ms, blocked_by: e.blocked_by, output: e.output });
          if (e.type === 'preview') ui.preview = e.preview;
          if (e.type === 'done') ui.usage = e.usage;
          send(e);
        },
      });
      await q(`UPDATE chat_sessions SET messages=$2, state=$3, ui = ui || $4::jsonb, updated_at=now() WHERE id=$1`,
        [s.id, JSON.stringify(out.messages), JSON.stringify(out.state), JSON.stringify([{ role: 'user', text: body.message }, ui])]);
    } catch (e: any) {
      console.error('genie', e);
      send({ type: 'error', message: friendly(e) });
    }
    res.end();
  });

  return r;
}

function friendly(e: any) {
  const m = String(e?.message ?? e);
  if ([401, 403].includes(e?.statusCode) || /api key/i.test(m)) return 'Genie’s language model is not available right now. The menu, cart and MCP server still work.';
  if (e?.statusCode === 429 || /quota|rate limit/i.test(m)) return 'Genie is getting a lot of requests right now. Try again in a few seconds.';
  if (/abort/i.test(m)) return 'Stopped.';
  return 'Genie hit an error. Please try again.';
}
