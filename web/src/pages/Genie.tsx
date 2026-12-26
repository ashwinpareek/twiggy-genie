import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, inr, allergenLabel, type Profile } from '../api';
import { Logo } from '../components/Logo';
import { Trace, type ToolRun } from '../components/Trace';
import { CartPanel, type GuardEvent } from '../components/CartPanel';
import { ProfileFields, type ProfileDraft } from '../components/ProfileFields';
import { useVoice } from '../components/useVoice';
import { DishPicks, picksFrom } from '../components/DishPicks';
import { DishArt, Thali } from '../components/DishArt';
import { CuisineRow } from '../components/CuisineRow';
import './genie.css';
import './forms.css';

type Msg =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; tools: ToolRun[]; preview?: any; usage?: any; error?: string; live?: boolean }
  | { role: 'event'; text: string };

const DIET_LABEL: Record<string, string> = { veg: 'Veg', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-veg' };

export default function Genie() {
  const nav = useNavigate();
  const { state: from } = useLocation();
  const asked = useRef(false);
  const [me, setMe] = useState<Profile | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [session, setSession] = useState<string | undefined>();
  const [sessions, setSessions] = useState<any[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<any>(null);
  const [order, setOrder] = useState<any>(null);
  const [guards, setGuards] = useState<GuardEvent[]>([]);
  const [chips, setChips] = useState<{ chips: string[]; slot: string; weather: any } | null>(null);
  const [drawer, setDrawer] = useState<null | 'profile' | 'connect'>(null);
  const [sheet, setSheet] = useState(false);
  const [speak, setSpeak] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const voice = useVoice((text) => send(text));

  // ---------- bootstrap ----------
  useEffect(() => {
    api('/api/me').then((r) => setMe(r.user)).catch(() => nav('/login'));
    api('/api/cart').then(setCart).catch(() => {});
    api('/api/guard-log').then((r) => setGuards(r.events)).catch(() => {});
    api('/api/orders').then((r) => r.orders[0] && api(`/api/orders/${r.orders[0].order_id}`).then(setOrder)).catch(() => {});
    api('/api/chat/sessions').then((r) => setSessions(r.sessions)).catch(() => {});
    api('/api/chat/suggestions').then(setChips).catch(() => {});
  }, [nav]);

  // ---------- live updates: cart, guard decisions, order status ----------
  useEffect(() => {
    if (!me) return;
    const es = new EventSource('/api/events');
    es.addEventListener('cart', (e) => setCart(JSON.parse((e as MessageEvent).data).cart));
    es.addEventListener('guard', (e) => { const g = JSON.parse((e as MessageEvent).data); setGuards((x) => [g, ...x].slice(0, 40)); });
    es.addEventListener('order', (e) => { setOrder(JSON.parse((e as MessageEvent).data).order); api('/api/cart').then(setCart); });
    es.addEventListener('order_status', (e) => {
      const d = JSON.parse((e as MessageEvent).data);
      api(`/api/orders/${d.order_id}`).then(setOrder);
      setMsgs((m) => [...m, { role: 'event', text: `${d.order_id}: ${d.note}` }]);
    });
    return () => es.close();
  }, [me]);

  useEffect(() => { 
    // Keep the latest question at the top, so a long reply never pushes its own bill out of view.
    const box = streamRef.current;
    if (!box || !msgs.length) return;
    const asks = box.querySelectorAll<HTMLElement>('.msg.user');
    const ask = asks[asks.length - 1];
    const end = msgs[msgs.length - 1].role === 'event' || !ask;
    const top = end ? box.scrollHeight : box.scrollTop + ask.getBoundingClientRect().top - box.getBoundingClientRect().top - 16;
    box.scrollTo({ top, behavior: 'smooth' });
  }, [msgs]);

  const patchLast = useCallback((fn: (m: Extract<Msg, { role: 'assistant' }>) => void) => {
    setMsgs((all) => {
      const copy = [...all];
      for (let i = copy.length - 1; i >= 0; i--) {
        const m = copy[i];
        if (m.role === 'assistant') { const n = { ...m, tools: [...m.tools] }; fn(n); copy[i] = n; break; }
      }
      return copy;
    });
  }, []);

  // ---------- send a message, stream the reply ----------
  async function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    setInput('');
    setBusy(true);
    setMsgs((m) => [...m, { role: 'user', text: t }, { role: 'assistant', text: '', tools: [], live: true }]);
    const ac = new AbortController();
    abortRef.current = ac;
    let spoken = '';
    try {
      const res = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session_id: session, message: t }), signal: ac.signal });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({})))?.error?.message ?? 'Genie is unavailable');
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
          const line = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          const e = JSON.parse(line.slice(6));
          if (e.type === 'session') { setSession(e.id); }
          else if (e.type === 'text') { spoken += e.delta; patchLast((m) => { m.text += e.delta; }); }
          else if (e.type === 'tool_call') patchLast((m) => { m.tools.push({ id: e.id, name: e.name, input: e.input }); });
          else if (e.type === 'tool_result') patchLast((m) => { const tt = m.tools.find((x) => x.id === e.id); if (tt) Object.assign(tt, { ok: e.ok, ms: e.ms, output: e.output, blocked_by: e.blocked_by }); });
          else if (e.type === 'preview') patchLast((m) => { m.preview = e.preview; });
          else if (e.type === 'done') patchLast((m) => { m.usage = e.usage; });
          else if (e.type === 'error') patchLast((m) => { m.error = e.message; });
        }
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') patchLast((m) => { m.error = err.message; });
    } finally {
      patchLast((m) => { m.live = false; });
      setBusy(false);
      abortRef.current = null;
      if (speak && spoken) voice.say(spoken);
      api('/api/chat/sessions').then((r) => setSessions(r.sessions)).catch(() => {});
    }
  }

  // Arriving from a cuisine on the landing page: ask for it once.
  useEffect(() => {
    if (!me || !from?.cuisine || asked.current) return;
    asked.current = true;
    nav('/genie', { replace: true, state: null });
    send(cuisineAsk(from.cuisine));
  }, [me]);

  async function openSession(id: string) {
    if (!id) { setSession(undefined); setMsgs([]); setInput(''); inputRef.current?.focus({ preventScroll: true }); return; }
    const s = await api(`/api/chat/sessions/${id}`);
    setSession(id);
    setMsgs(s.ui.map((m: any) => (m.role === 'user' ? m : { ...m, tools: m.tools ?? [] })));
  }

  async function logout() { await api('/api/auth/logout', { method: 'POST' }); nav('/'); }

  const empty = msgs.length === 0;
  const cartCount = cart && !cart.empty ? cart.items.reduce((s: number, i: any) => s + i.qty, 0) : 0;

  return (
    <div className="genie">
      <header className="g-top">
        <Link to="/" aria-label="Twiggy home"><Logo sub="genie" /></Link>
        <button className="g-new" onClick={() => openSession('')} disabled={empty || busy} aria-label="New conversation" title="New conversation">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M2.5 8h11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
        <select className="g-sessions" value={session ?? ''} onChange={(e) => openSession(e.target.value)} aria-label="Conversations">
          <option value="">New conversation</option>
          {sessions.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
        {me && (
          <button className="g-profile" onClick={() => setDrawer('profile')} aria-label="Edit profile">
            <span className={`vmark ${me.diet === 'nonveg' ? 'nonveg' : me.diet === 'eggetarian' ? 'egg' : ''}`} aria-hidden="true" />
            <span>{DIET_LABEL[me.diet]}</span>
            {me.allergens.length > 0 && <span className="g-no">no {me.allergens.map(allergenLabel).join(', ')}</span>}
            <span className="g-dim">{inr(me.budget_rupees)} · {me.city}</span>
          </button>
        )}
        <div className="g-top-right">
          <button className="btn ghost small" onClick={() => setDrawer('connect')}>Use in Claude</button>
          <button className="btn ghost small" onClick={logout}>Sign out</button>
        </div>
      </header>

      <main className="g-main">
        <section className="g-chat" aria-label="Chat with Genie">
          <div className="g-stream" ref={streamRef}>
            {empty ? (
              <div className="g-hello">
                <div className="g-table table">
                <div className="g-spread" aria-hidden="true"><Thali className="served q1" /><DishArt name="Masala Dosa" size={150} className="served q2" /></div>
                <h1>{greeting(chips?.slot)}{me?.name && me.name !== 'Guest' && me.name !== 'Twiggy user' ? `, ${me.name.split(' ')[0]}` : ''}.</h1>
                <p>Say what you feel like, in English or Hinglish. You’ll see the bill before anything is ordered.{chips?.weather && ` It’s ${chips.weather.temp_c}°C and ${chips.weather.label} in ${me?.city}.`}</p>
                </div>
                <CuisineRow diet={me?.diet} allergens={me?.allergens} onPick={(c) => send(cuisineAsk(c))} />
                <div className="g-chips">
                  {(chips?.chips ?? ['Something spicy under ₹300 that arrives in 30 minutes', 'A light South Indian breakfast', 'kuch teekha chahiye, 300 ke andar']).map((c) => (
                    <button key={c} onClick={() => send(c)}>{c}</button>
                  ))}
                </div>
              </div>
            ) : msgs.map((m, i) => <Message key={i} m={m} onAsk={send} busy={busy} last={i === msgs.length - 1} retry={lastAsk(msgs, i)} placed={orderedAfter(msgs, i)} cart={cart} onCart={setCart} />)}
          </div>

          {voice.error && <p className="g-voice-error" role="alert">{voice.error}</p>}
          <form className="g-compose" onSubmit={(e) => { e.preventDefault(); send(input); }}>
            {voice.supported && (
              <button type="button" className={`g-icon ${voice.listening ? 'on' : ''}`} onClick={voice.toggle} aria-pressed={voice.listening} aria-label={voice.listening ? 'Stop listening' : 'Speak your order'}>
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3" fill="currentColor" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
              </button>
            )}
            <label className="sr-only" htmlFor="g-input">Message Genie</label>
            <input id="g-input" ref={inputRef} value={voice.listening ? voice.interim || input : input} onChange={(e) => setInput(e.target.value)}
              placeholder={voice.transcribing ? 'Writing that down…' : voice.listening ? 'Listening… tap the mic when done' : 'What’ll it be?'} autoComplete="off" maxLength={1000} />
            <button type="button" className={`g-icon ${speak ? 'on' : ''}`} onClick={() => { setSpeak(!speak); if (speak) speechSynthesis.cancel(); }} aria-pressed={speak} aria-label="Read replies aloud">
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" /><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" /></svg>
            </button>
            {busy ? (
              <button type="button" className="btn small" onClick={() => abortRef.current?.abort()}>Stop</button>
            ) : (
              <button className="btn haldi small g-send" disabled={!input.trim()} aria-label="Send"><span>Send</span><svg width="17" height="17" viewBox="0 0 17 17" aria-hidden="true"><path d="M8.5 14.5v-12M3.5 7.5l5-5 5 5" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
            )}
          </form>
        </section>

        {sheet && <div className="g-sheet-bg" onClick={() => setSheet(false)} aria-hidden="true" />}
        <div className={`g-side ${sheet ? 'open' : ''}`}>
          <button className="g-sheet-handle" onClick={() => setSheet(!sheet)} aria-expanded={sheet}>
            {cartCount ? `Cart · ${cartCount} item${cartCount === 1 ? '' : 's'} · ${inr(cart.total_rupees)}` : order ? `Order ${order.order_id} · ${order.status.replace(/_/g, ' ').toLowerCase()}` : 'Cart and checks'}
            <svg width="14" height="9" viewBox="0 0 14 9" aria-hidden="true"><path d="M2 7l5-5 5 5" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <CartPanel cart={cart} order={order} guards={guards} onCart={setCart} onAsk={(t) => { setSheet(false); send(t); }} />
        </div>
      </main>

      {drawer && me && <Drawer kind={drawer} me={me} onClose={() => setDrawer(null)} onConnect={() => setDrawer('connect')} onLogout={logout} onSaved={(u) => { setMe(u); setDrawer(null); }} />}
    </div>
  );
}

const cuisineAsk = (c: string) => `What ${c} dishes can I get?`;

// The only markdown Genie's models use is **bold**.
function Rich({ text }: { text: string }) {
  return <>{text.trim().split(/\*\*(.+?)\*\*/g).map((s, i) => (i % 2 ? <strong key={i}>{s}</strong> : s))}</>;
}

function greeting(slot?: string) {
  if (slot === 'breakfast') return 'Good morning';
  if (slot === 'lunch') return 'Lunch time';
  if (slot === 'evening snacks') return 'Chai time';
  if (slot === 'late night') return 'Still up';
  return 'Good evening';
}

// The user's words that led to message i, for "Try again".
function lastAsk(msgs: Msg[], i: number) {
  for (let j = i - 1; j >= 0; j--) { const m = msgs[j]; if (m.role === 'user') return m.text; }
  return '';
}
// A preview is stamped once a later turn placed it, before any newer preview.
function orderedAfter(msgs: Msg[], i: number): string | undefined {
  for (const m of msgs.slice(i + 1)) {
    if (m.role !== 'assistant') continue;
    const t = m.tools.find((x) => x.name === 'place_order' && x.ok);
    if (t) return t.output?.order_id ?? 'ORDERED';
    if (m.preview) return undefined;
  }
  return undefined;
}

// "(My language model is at its limit…)" is a status note, not part of the reply.
function splitNote(text: string): [string, string] {
  const i = text.indexOf('(My language model');
  return i < 0 ? [text, ''] : [text.slice(0, i).trim(), text.slice(i).replace(/^\(|\)\s*$/g, '').trim()];
}

function Message({ m, onAsk, busy, last, retry, placed, cart, onCart }: { m: Msg; onAsk: (t: string) => void; busy: boolean; last: boolean; retry: string; placed?: string; cart: any; onCart: (c: any) => void }) {
  if (m.role === 'user') return <div className="msg user"><p>{m.text}</p></div>;
  if (m.role === 'event') return <div className="msg event"><span className="ev-dot" aria-hidden="true" />{m.text}</div>;
  const p = m.preview;
  const [body, note] = splitNote(m.text);
  const picks = m.live ? [] : picksFrom(m.tools, p?.summary.items);
  return (
    <div className="msg bot">
      <Trace tools={m.tools} />
      {body ? <p><Rich text={body} />{m.live && <span className="caret" aria-hidden="true" />}</p>
        : m.live && <p className="thinking" role="status"><Steam />{m.tools.length ? 'Checking it over' : 'Reading your order'}</p>}
      {p && (
        <div className="receipt preview">
          <div className="rc-head"><b>PLEASE CONFIRM</b><span className="rc-dim">{p.summary.restaurant?.name} · {p.summary.eta_min} min</span></div>
          {p.summary.items.map((it: any) => <div className="rc-row" key={it.dish_id}><span>{it.qty} × {it.name}</span><span>{inr(it.line_total_rupees)}</span></div>)}
          <div className="rc-rule" />
          <div className="rc-row rc-total"><span>Total</span><span>{inr(p.summary.total_rupees)}</span></div>
          <div className="rc-row rc-dim"><span>To</span><span>{p.deliver_to}</span></div>
          {last && !busy && p.expires_at && <div className="rc-row rc-dim"><span>Confirm by</span><span>{new Date(p.expires_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</span></div>}
          {placed && <div className="pv-placed"><span className="stamp thunk">ORDERED {placed}</span></div>}
          {p.requires_acknowledgement?.length > 0 && <p className="pv-ack"><span className="stamp wait">ASKS TWICE</span> {p.summary.total_rupees > 2000 ? 'Above ₹2,000' : 'Over your budget'}, so Genie will check the amount once more.</p>}
          {last && !busy && (
            <div className="pv-actions">
              <button className="btn haldi small" onClick={() => onAsk('Yes, place it')}>Yes, place it</button>
              <button className="btn ghost small" onClick={() => onAsk('Not yet, I want to change something')}>Change something</button>
            </div>
          )}
        </div>
      )}
      {picks.length > 0 && <DishPicks picks={picks} also={!!p} cart={cart} onCart={onCart} />}
      {m.error && <div className="msg-error" role="alert"><span>{m.error}</span>{last && !busy && retry && <button className="btn ghost small" onClick={() => onAsk(retry)}>Try again</button>}</div>}
      {note && <p className="msg-note">{note}</p>}
      {m.usage && <div className="usage">{m.usage.tool_calls} tool call{m.usage.tool_calls === 1 ? '' : 's'} · {(m.usage.ms / 1000).toFixed(1)} s · {['code', 'basic'].includes(m.usage.model) ? 'no model used' : `$${m.usage.cost_usd.toFixed(4)}`}</div>}
    </div>
  );
}

function Steam() {
  return <svg className="steam" width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><path className="s" d="M9 11c-2-2 2-3.5 0-6M13 11c-2-2 2-3.5 0-6M17 11c-2-2 2-3.5 0-6" /><path className="b" d="M3 14h20a10 8.5 0 0 1-20 0Z" /></svg>;
}

function Drawer({ kind, me, onClose, onSaved, onConnect, onLogout }: { kind: 'profile' | 'connect'; me: Profile; onClose: () => void; onConnect: () => void; onLogout: () => void; onSaved: (u: Profile) => void }) {
  const [draft, setDraft] = useState<ProfileDraft>({ diet: me.diet, allergens: me.allergens, city: me.city, budget: me.budget_rupees, address: me.address, name: me.name });
  const [token, setToken] = useState('');
  const [copied, setCopied] = useState(false);
  const xRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { const back = document.activeElement as HTMLElement | null; xRef.current?.focus({ preventScroll: true }); return () => back?.focus?.({ preventScroll: true }); }, []);
  const [err, setErr] = useState('');
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onClose]);

  async function save() {
    try { onSaved((await api('/api/me', { method: 'PATCH', json: draft })).user); } catch (e: any) { setErr(e.message); }
  }
  const origin = location.origin;
  return (
    <div className="drawer-bg" onClick={onClose}>
      <div className="drawer" role="dialog" aria-modal="true" aria-label={kind === 'profile' ? 'Your profile' : 'Use Twiggy in Claude'} onClick={(e) => e.stopPropagation()}>
        <button ref={xRef} className="drawer-x" onClick={onClose} aria-label="Close">×</button>
        {kind === 'profile' ? (
          <>
            <h2>Your profile</h2>
            <p className="g-dim">Genie and every connected assistant must follow this. Changes apply to the next tool call.</p>
            <ProfileFields value={draft} onChange={setDraft} withAddress />
            {err && <p className="form-error">{err}</p>}
            <button className="btn" onClick={save}>Save profile</button>
            <div className="drawer-more">
              <button className="btn ghost small" onClick={onConnect}>Use in Claude</button>
              <button className="btn ghost small" onClick={onLogout}>Sign out</button>
            </div>
          </>
        ) : (
          <>
            <h2>Use Twiggy in Claude or ChatGPT</h2>
            <p className="g-dim">Your assistant orders as you, with the same diet, allergy and budget checks. The token lasts 30 days.</p>
            {token ? <><pre className="code light"><code>{token}</code></pre><button className="btn small" style={{ justifySelf: 'start' }} onClick={() => { navigator.clipboard.writeText(token); setCopied(true); setTimeout(() => setCopied(false), 1600); }}>{copied ? 'Copied' : 'Copy token'}</button></> : <button className="btn" onClick={async () => setToken((await api('/api/me/mcp-token', { method: 'POST' })).token)}>Create a token</button>}
            <p className="g-dim">Endpoint <code>{origin}/mcp</code> (Streamable HTTP, header <code>Authorization: Bearer &lt;token&gt;</code>).</p>
          </>
        )}
      </div>
    </div>
  );
}
