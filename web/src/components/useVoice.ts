import { useEffect, useRef, useState } from 'react';

// Voice in (Web Speech recognition, en-IN understands Hinglish well) and voice out (speechSynthesis).
export function useVoice(onFinal: (text: string) => void) {
  const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition : undefined;
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const rec = useRef<any>(null);
  const cb = useRef(onFinal);
  cb.current = onFinal;

  useEffect(() => () => rec.current?.abort?.(), []);

  function toggle() {
    if (!SR) return;
    if (listening) { rec.current?.stop(); return; }
    const r = new SR();
    r.lang = 'en-IN';
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e: any) => {
      let fin = '', tmp = '';
      for (const res of e.results) (res.isFinal ? (fin += res[0].transcript) : (tmp += res[0].transcript));
      setInterim(tmp || fin);
      if (fin) { setInterim(''); cb.current(fin); }
    };
    r.onend = () => { setListening(false); setInterim(''); };
    r.onerror = () => { setListening(false); setInterim(''); };
    rec.current = r;
    setListening(true);
    r.start();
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

  return { supported: !!SR, listening, interim, toggle, say };
}
