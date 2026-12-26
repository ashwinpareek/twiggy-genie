import { useEffect, useRef, useState } from 'react';

const BLOCKED = 'This browser is blocking the microphone. Click the icon left of the address bar, allow the microphone, and try again. In-app browsers may not allow it at all, so use Chrome or Safari.';
const MAX_MS = 10_000;

// Voice in: the browser's own speech recognition (en-IN copes with Hinglish). If the
// browser has none, or it never starts, we record a short clip and the server
// transcribes it. Voice out: speechSynthesis.
export function useVoice(onFinal: (text: string) => void) {
  const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition : undefined;
  const canRecord = typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && 'MediaRecorder' in window;
  const [state, setState] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const stopRef = useRef<(() => void) | null>(null);
  const useRecorder = useRef(!SR);
  const cb = useRef(onFinal);
  cb.current = onFinal;

  useEffect(() => () => stopRef.current?.(), []);

  function idle(message = '') { stopRef.current = null; setState('idle'); setInterim(''); setError(message); }

  async function record() {
    if (!canRecord) return idle('This browser has no voice input. Please type instead, or use Chrome or Safari.');
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e: any) { return idle(e?.name === 'NotFoundError' ? 'No microphone found.' : BLOCKED); }
    const rec = new MediaRecorder(stream);
    const parts: Blob[] = [];
    const timer = window.setTimeout(() => rec.state !== 'inactive' && rec.stop(), MAX_MS);
    rec.ondataavailable = (e) => parts.push(e.data);
    rec.onstop = async () => {
      clearTimeout(timer);
      stream.getTracks().forEach((t) => t.stop());
      stopRef.current = null;
      setState('transcribing');
      try {
        const res = await fetch('/api/transcribe', { method: 'POST', headers: { 'content-type': rec.mimeType || 'audio/webm' }, body: new Blob(parts) });
        const body = await res.json();
        if (!res.ok) return idle(body?.error?.message ?? 'I couldn’t transcribe that.');
        idle(body.text ? '' : 'I didn’t catch that. Try again a little closer to the mic.');
        if (body.text) cb.current(body.text);
      } catch { idle('I couldn’t transcribe that. Check your connection.'); }
    };
    stopRef.current = () => rec.state !== 'inactive' && rec.stop();
    rec.start();
  }

  function recognise() {
    const r = new SR();
    r.lang = 'en-IN';
    r.interimResults = true;
    r.continuous = false;
    let over = false;
    const finish = (message = '') => { if (!over) { over = true; clearTimeout(watchdog); idle(message); } };
    const fallBack = () => { if (over) return; over = true; clearTimeout(watchdog); useRecorder.current = true; r.abort(); record(); };
    // Some browsers expose the API but never start it, and report nothing.
    const watchdog = window.setTimeout(fallBack, 4000);
    r.onaudiostart = () => clearTimeout(watchdog);
    r.onresult = (e: any) => {
      let fin = '', tmp = '';
      for (const res of e.results) (res.isFinal ? (fin += res[0].transcript) : (tmp += res[0].transcript));
      setInterim(tmp || fin);
      if (fin && !over) { finish(); cb.current(fin); }
    };
    r.onerror = (e: any) => {
      // "not-allowed" can mean the speech service, not the mic. Recording asks for the mic itself, so it settles it.
      if (['network', 'not-allowed', 'service-not-allowed', 'language-not-supported'].includes(e.error)) fallBack();
      else if (e.error === 'audio-capture') finish('No microphone found.');
      else finish(e.error === 'no-speech' ? 'I didn’t hear anything. Tap the mic and speak.' : '');
    };
    r.onend = () => finish();
    stopRef.current = () => r.stop();
    r.start();
  }

  async function toggle() {
    if (state === 'transcribing') return;
    if (state === 'listening') { stopRef.current?.(); return; }
    setError('');
    const mic = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).catch(() => null);
    if (mic?.state === 'denied') return idle(BLOCKED);
    setState('listening');
    if (useRecorder.current) record(); else recognise();
  }

  function say(text: string) {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/₹/g, 'rupees ').slice(0, 600));
    const v = speechSynthesis.getVoices().find((x) => x.lang === 'en-IN') ?? speechSynthesis.getVoices().find((x) => x.lang.startsWith('en'));
    if (v) u.voice = v;
    u.rate = 1.04;
    speechSynthesis.speak(u);
  }

  return { supported: !!SR || canRecord, listening: state === 'listening', transcribing: state === 'transcribing', interim, error, toggle, say };
}
