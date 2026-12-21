import { useEffect, useRef } from 'react';

// Chamfered block wordmark that rises letter by letter as it scrolls into view.
// Ported from the "footer wordmark" part in the motion library (Figure), with W and Y added.
const G: Record<string, [number, number[][]]> = {
  T: [4, [[0, 0, 1.9, 0, 1.9, 6, 1, 6, 1, 1.6, 0, 1.6], [2.1, 0, 4, 0, 4, 1.6, 3, 1.6, 3, 6, 2.1, 6]]],
  W: [5.2, [[0, 0, 1.6, 0, 1.6, 6, 1.2, 6, 0, 4.8], [1.8, 2.4, 3.4, 2.4, 3.4, 6, 1.8, 6], [3.6, 0, 5.2, 0, 5.2, 4.8, 4, 6, 3.6, 6]]],
  I: [1.6, [[0, 0, 1.6, 0, 1.6, 6, 0, 6]]],
  G: [4, [[0, 1.2, 1.2, 0, 1.9, 0, 1.9, 6, 1.2, 6, 0, 4.8], [2.1, 0, 2.8, 0, 4, 1.2, 4, 2, 2.1, 2], [2.1, 3, 4, 3, 4, 4.8, 2.8, 6, 2.1, 6]]],
  Y: [4, [[0, 0, 1.9, 0, 1.9, 3.6, 1.2, 3.6, 0, 2.4], [2.1, 0, 4, 0, 4, 2.4, 2.8, 3.6, 2.8, 6, 1.2, 6, 1.2, 3.8, 2.1, 3.8]]],
};

export function Wordmark({ word = 'TWIGGY', className }: { word?: string; className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const gap = 0.22;
  let x = 0;
  const letters = [...word].map((ch) => {
    const [w, polys] = G[ch];
    const at = x;
    x += w + gap;
    return { at, polys };
  });
  const width = x - gap;

  useEffect(() => {
    const svg = ref.current!;
    const gs = [...svg.querySelectorAll<SVGGElement>('g')];
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const back = (t: number) => { const c = 1.6; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
    let raf = 0;
    const draw = () => {
      raf = 0;
      const r = svg.getBoundingClientRect();
      const vh = innerHeight;
      const p = reduce ? 1 : Math.min(1, Math.max(0, (vh - r.top) / (r.height * 1.15)));
      gs.forEach((g, i) => {
        const t = Math.min(1, Math.max(0, (p - 0.1 - i * 0.07) / 0.45));
        const e = t <= 0 ? 0 : back(t);
        g.setAttribute('transform', `translate(${letters[i].at} ${(1 - e) * 7})`);
      });
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(draw); };
    draw();
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll);
    return () => { removeEventListener('scroll', onScroll); removeEventListener('resize', onScroll); cancelAnimationFrame(raf); };
  }, [word]);

  return (
    <svg ref={ref} className={className} viewBox={`0 0 ${width} 6`} preserveAspectRatio="none" aria-label={word.toLowerCase()} role="img" style={{ overflow: 'hidden' }}>
      {letters.map((l, i) => (
        <g key={i} transform={`translate(${l.at} 7)`}>
          {l.polys.map((p, j) => <polygon key={j} points={p.reduce<string[]>((a, v, k) => (k % 2 ? (a[a.length - 1] += ',' + v, a) : [...a, String(v)]), []).join(' ')} />)}
        </g>
      ))}
    </svg>
  );
}
