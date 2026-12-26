// Dish pictures: a photo when there is one, otherwise a drawing. Every dish name maps
// to one of ~30 small top-down plates drawn here in SVG. The mapping is by name, never
// random: a dish we don't recognise gets a plain covered plate, not a wrong one.
import { memo, useState, type ReactNode } from 'react';

const RIM = '#b7c0b8', STEEL = '#f3f5f1', WELL = '#d5dcd4', EDGE = '#a9b3ab';
const LEAF = '#2f7a4c', LEAF_D = '#1f5a37', CHILLI = '#cf3a22', LEMON = '#f2c230', CREAM = '#fdf6e6', CHAR = '#8a5a2b';

// Small deterministic scatter, so grains and garnish look hand-placed but never move.
function scatter(n: number, r: number, seed: number, cx = 50, cy = 50) {
  let s = seed * 0x9e3779b1;
  const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return Array.from({ length: n }, () => {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r;
    return { x: +(cx + Math.cos(a) * d).toFixed(1), y: +(cy + Math.sin(a) * d).toFixed(1), a: Math.round(rnd() * 180), k: rnd() };
  });
}

const Plate = ({ children }: { children: ReactNode }) => (
  <>
    <circle cx="50" cy="50" r="47" fill={RIM} />
    <circle cx="50" cy="50" r="45" fill={STEEL} />
    <circle cx="50" cy="50" r="37" fill={WELL} />
    <path d="M14 38A38 38 0 0 1 38 14" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" />
    {children}
  </>
);
const Bowl = ({ fill, dark, children }: { fill: string; dark: string; children?: ReactNode }) => (
  <>
    <circle cx="50" cy="50" r="46" fill={EDGE} />
    <circle cx="50" cy="50" r="44" fill={STEEL} />
    <circle cx="50" cy="50" r="37" fill={dark} />
    <circle cx="50" cy="51.5" r="35.5" fill={fill} />
    <path d="M12 40A40 40 0 0 1 40 12" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" />
    {children}
  </>
);
const Katori = ({ x, y, r = 11, fill, children }: { x: number; y: number; r?: number; fill: string; children?: ReactNode }) => (
  <g>
    <circle cx={x} cy={y} r={r + 2.2} fill={EDGE} />
    <circle cx={x} cy={y} r={r + 1.2} fill={STEEL} />
    <circle cx={x} cy={y} r={r - 0.8} fill={fill} />
    {children}
  </g>
);
const Coriander = ({ n = 7, r = 24, seed = 3, cx = 50, cy = 50 }) => (
  <>{scatter(n, r, seed, cx, cy).map((p, i) => <path key={i} transform={`translate(${p.x} ${p.y}) rotate(${p.a * 2})`} d="M0-3.4C2.4-2.6 2.6.4 0 3 -2.6.4-2.4-2.6 0-3.4Z" fill={i % 2 ? LEAF : LEAF_D} />)}</>
);
const CurryLeaf = ({ x, y, a = 0, s = 1 }: { x: number; y: number; a?: number; s?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${a}) scale(${s})`}><path d="M0-8C5-4 5 4 0 8-5 4-5-4 0-8Z" fill={LEAF_D} /><path d="M0-6V6" stroke="#5fa277" strokeWidth=".9" /></g>
);
const Lemon = ({ x, y, a = 0 }: { x: number; y: number; a?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${a})`}><path d="M-8 0A8 8 0 0 0 8 0Z" fill={LEMON} /><path d="M-6 0A6 6 0 0 0 6 0Z" fill="#fbe38c" /><path d="M0 0V5.6M0 0L-4 4M0 0L4 4" stroke={LEMON} strokeWidth=".9" /></g>
);
const Onion = ({ x, y, r = 6 }: { x: number; y: number; r?: number }) => (
  <g fill="none" stroke="#b5507e"><circle cx={x} cy={y} r={r} strokeWidth="1.6" fill="#f7e3ec" /><circle cx={x} cy={y} r={r * 0.55} strokeWidth="1.1" /></g>
);
const Chilli = ({ x, y, a = 0, c = CHILLI }: { x: number; y: number; a?: number; c?: string }) => (
  <g transform={`translate(${x} ${y}) rotate(${a})`}><path d="M-9 0C-5-4 4-3 9 3 3 3-5 4-9 0Z" fill={c} /><path d="M-9 0L-12-2" stroke={LEAF_D} strokeWidth="1.8" strokeLinecap="round" /></g>
);
const Grains = ({ r = 30, n = 90, base, c, seed = 5 }: { r?: number; n?: number; base: string; c: string[]; seed?: number }) => (
  <>
    <circle cx="50" cy="50" r={r + 2} fill={base} />
    {scatter(n, r, seed).map((p, i) => <rect key={i} x={p.x - 2.8} y={p.y - 0.8} width="5.6" height="1.7" rx=".85" transform={`rotate(${p.a} ${p.x} ${p.y})`} fill={c[i % c.length]} />)}
  </>
);
const Cubes = ({ c = CREAM, d = '#e6cf9f', char = false }: { c?: string; d?: string; char?: boolean }) => (
  <>{[[36, 38, 12], [56, 33, -18], [66, 52, 22], [44, 56, -8], [58, 68, 10], [31, 60, 30]].map(([x, y, a], i) => (
    <g key={i} transform={`translate(${x} ${y}) rotate(${a})`}><rect x="-6.2" y="-4.8" width="12.4" height="11.4" rx="2.4" fill={d} /><rect x="-6.2" y="-6.2" width="12.4" height="11.4" rx="2.4" fill={c} />{char && <path d="M-3.5-3.6L3.5 2.6" stroke={CHAR} strokeWidth="1.6" strokeLinecap="round" />}</g>
  ))}</>
);
const Chunks = ({ c, d }: { c: string; d: string }) => (
  <>{[[37, 38, 10], [59, 37, 70], [66, 56, 130], [46, 57, 200], [55, 71, 20], [31, 57, 300]].map(([x, y, a], i) => (
    <g key={i} transform={`translate(${x} ${y}) rotate(${a})`}><path d="M-8 1C-8-6-1-8 4-6 9-4 9 3 5 6 0 9-8 8-8 1Z" fill={d} /><path d="M-7 0C-7-6-1-7 4-5 8-3 7 2 4 4 0 6-7 6-7 0Z" fill={c} /></g>
  ))}</>
);
const Swirl = ({ c = '#fff4dc' }) => <path d="M30 52C34 38 50 34 60 42 68 50 60 62 50 60 42 58 43 49 50 49" stroke={c} strokeWidth="2.6" fill="none" strokeLinecap="round" opacity=".9" />;
const Balls = ({ pts, r, c, d, hi }: { pts: number[][]; r: number; c: string; d: string; hi: string }) => (
  <>{pts.map(([x, y], i) => <g key={i}><circle cx={x} cy={y + 1.6} r={r} fill={d} /><circle cx={x} cy={y} r={r} fill={c} /><path d={`M${x - r * 0.55} ${y - r * 0.2}A${r * 0.6} ${r * 0.6} 0 0 1 ${x} ${y - r * 0.6}`} stroke={hi} strokeWidth="1.6" fill="none" strokeLinecap="round" /></g>)}</>
);
const Egg = ({ x, y, a = 0 }: { x: number; y: number; a?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${a})`}><ellipse rx="9" ry="7.2" cy="1.2" fill="#d9d2bf" /><ellipse rx="9" ry="7.2" fill="#fffdf6" /><circle cx="1" r="3.9" fill="#f0a91c" /></g>
);
const Leg = ({ x, y, a = 0, c = '#b5582a' }: { x: number; y: number; a?: number; c?: string }) => (
  <g transform={`translate(${x} ${y}) rotate(${a})`}><path d="M8 0L19 0" stroke="#f7efdc" strokeWidth="4" strokeLinecap="round" /><path d="M-13 1C-13-9 0-11 10-3 12-1 12 2 10 4 0 12-13 10-13 1Z" fill="#8c3f1b" /><path d="M-12 0C-12-8 0-10 9-3 11-1 10 1 8 3 0 9-12 8-12 0Z" fill={c} /><path d="M-6-3L-2-6M-1 0L4-3" stroke="#7a3414" strokeWidth="1.6" strokeLinecap="round" /></g>
);
const Prawn = ({ x, y, a = 0 }: { x: number; y: number; a?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${a})`} fill="none" strokeLinecap="round"><path d="M-7 5A9 9 0 1 1 6 6" stroke="#f08a5d" strokeWidth="6.4" /><path d="M-5-4L-7.5-6M0-7V-10M5-4L7.5-6" stroke="#fbd0b8" strokeWidth="1.5" /><path d="M6 7L10 10M6 7L5 12" stroke="#cf5a33" strokeWidth="2.2" /></g>
);
const Bun = ({ x, y, s = 1 }: { x: number; y: number; s?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}><rect x="-13" y="-10" width="26" height="23" rx="9" fill="#b8712c" /><rect x="-13" y="-12" width="26" height="23" rx="9" fill="#e2a04d" /><path d="M-7-7C-3-9.5 3-9.5 7-7" stroke="#f6cd8c" strokeWidth="2.4" fill="none" strokeLinecap="round" /></g>
);
const Bread = ({ r = 27, x = 50, y = 50, puffy = false }: { r?: number; x?: number; y?: number; puffy?: boolean }) => (
  <g><circle cx={x} cy={y + 1.8} r={r} fill="#c48a3e" /><circle cx={x} cy={y} r={r} fill={puffy ? '#efc27a' : '#edca8c'} />
    {puffy ? <path d={`M${x - r * 0.6} ${y - r * 0.2}A${r * 0.66} ${r * 0.66} 0 0 1 ${x + r * 0.1} ${y - r * 0.62}`} stroke="#fbe3b4" strokeWidth="4" fill="none" strokeLinecap="round" />
      : scatter(11, r * 0.8, 11, x, y).map((p, i) => <ellipse key={i} cx={p.x} cy={p.y} rx={1.6 + p.k * 2.4} ry={1.2 + p.k * 1.4} transform={`rotate(${p.a} ${p.x} ${p.y})`} fill="#b87a35" opacity=".75" />)}</g>
);

const biryani = (top: ReactNode, seed: number) => (
  <Bowl fill="#f4d693" dark="#b9812b"><Grains r={33} n={120} base="#f6dda2" c={['#fff6df', '#fbe7b5', '#f0a92c', '#fff6df', '#e98d2a']} seed={seed} />{top}<Coriander n={6} r={27} seed={seed + 2} /></Bowl>
);
const curry = (fill: string, dark: string, inside: ReactNode, garnish = 6) => <Bowl fill={fill} dark={dark}>{inside}<Coriander n={garnish} r={25} seed={8} /></Bowl>;

const dosa = (mysore: boolean) => (
  <Plate>
    <g transform="rotate(-24 50 54)"><rect x="8" y="46" width="84" height="22" rx="11" fill="#b56f26" /><rect x="8" y="43" width="84" height="22" rx="11" fill={mysore ? '#dd8a3a' : '#e8ab53'} /><path d="M14 50C34 46 62 46 86 50" stroke="#f8d79a" strokeWidth="3" fill="none" strokeLinecap="round" />
      {[20, 32, 45, 58, 70, 80].map((x, i) => <ellipse key={x} cx={x} cy={57 + (i % 2) * 3} rx="3.4" ry="1.7" fill={mysore ? '#a8431c' : '#c37c2c'} opacity=".7" />)}</g>
    <Katori x={33} y={28} r={10} fill="#eef3e2"><CurryLeaf x={33} y={28} a={50} s={0.6} /></Katori><Katori x={70} y={76} r={10} fill="#d3762a"><Coriander n={3} r={5} cx={70} cy={76} /></Katori>
  </Plate>
);

const ART: Record<string, () => ReactNode> = {
  dosa: () => dosa(false),
  mysore: () => dosa(true),
  idli: () => (
    <Plate><Balls r={13.5} c="#fffdf5" d="#d8d3c2" hi="#fff" pts={[[35, 38], [36, 66], [61, 32]]} /><Katori x={66} y={63} r={13} fill="#d3762a"><Coriander n={4} r={7} cx={66} cy={63} /><Chilli x={67} y={66} a={20} /></Katori></Plate>
  ),
  vada: () => (
    <Plate>{[[36, 40], [62, 35], [42, 67]].map(([x, y], i) => <g key={i}><circle cx={x} cy={y + 1.8} r="12.5" fill="#8f4f1b" /><circle cx={x} cy={y} r="12.5" fill="#cc8436" /><circle cx={x} cy={y} r="4" fill={WELL} /><path d={`M${x - 8} ${y - 3}A8.5 8.5 0 0 1 ${x - 1} ${y - 8.5}`} stroke="#edb56b" strokeWidth="2.2" fill="none" strokeLinecap="round" /></g>)}<Katori x={69} y={65} r={11} fill="#eef3e2"><CurryLeaf x={69} y={65} a={-30} s={0.7} /></Katori></Plate>
  ),
  upma: () => <Bowl fill="#f7ecc9" dark="#d5b878"><Grains r={31} n={70} base="#f7ecc9" c={['#fffaf0', '#ecd9a1']} seed={21} />{scatter(10, 26, 4).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2" fill={i % 3 ? '#e07a2c' : '#6fae52'} />)}<CurryLeaf x={42} y={42} a={30} /><CurryLeaf x={58} y={58} a={110} /></Bowl>,
  khichdi: () => <Bowl fill="#efc453" dark="#b98524"><Grains r={31} n={60} base="#efc453" c={['#f8dd8e', '#d9a02f']} seed={31} />{scatter(9, 25, 14).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.4" fill={i % 2 ? '#7fb55a' : '#e07a2c'} />)}<circle cx="50" cy="49" r="7" fill="#fbe9a8" /><Coriander n={5} r={24} /></Bowl>,
  // Drawn in more detail than the rest: it is also the centrepiece of the landing page.
  thali: () => (
    <>
      <circle cx="50" cy="50" r="47.5" fill="#9fa9a1" /><circle cx="50" cy="50" r="46.6" fill="#eef1ec" /><circle cx="50" cy="50" r="43.4" fill="#bcc6be" /><circle cx="50" cy="50.5" r="42.8" fill="#dde3dc" />
      <path d="M9.5 38A42 42 0 0 1 38 9.5M90.5 62A42 42 0 0 1 62 90.5" stroke="#fff" strokeWidth="1.1" fill="none" strokeLinecap="round" />
      <path d="M20 58A32 32 0 0 0 44 81" stroke="#fff" strokeWidth=".9" fill="none" strokeLinecap="round" opacity=".7" />
      {/* roti, folded over a second one */}
      <ellipse cx="53" cy="72.5" rx="17.5" ry="14" fill="#b97f36" opacity=".55" /><circle cx="52" cy="70" r="15.5" fill="#d9a85c" /><circle cx="52" cy="69.3" r="15.2" fill="#efcd90" />
      <path d="M37 68A15.2 15.2 0 0 1 67.1 67C58 62.5 46 63 37 68Z" fill="#f7dfb0" />
      {scatter(16, 12.5, 203, 52, 70).map((q, k) => <ellipse key={k} cx={q.x} cy={q.y} rx={0.6 + q.k * 1.1} ry={0.5 + q.k * 0.6} transform={`rotate(${q.a} ${q.x} ${q.y})`} fill="#a9692a" opacity={0.45 + q.k * 0.4} />)}
      {/* rice mound */}
      <circle cx="50" cy="42.5" r="12.2" fill="#b9b39d" opacity=".5" /><circle cx="50" cy="41.3" r="12" fill="#f3eddb" />
      {scatter(120, 11.3, 205, 50, 41).map((q, k) => <rect key={k} x={q.x - 1.3} y={q.y - 0.35} width="2.6" height=".7" rx=".35" transform={`rotate(${q.a} ${q.x} ${q.y})`} fill={['#fff', '#fffdf4', '#e9dfc3'][k % 3]} />)}
      <g transform="translate(50 40) scale(.34)"><CurryLeaf x={-7} y={0} a={-40} /><CurryLeaf x={6} y={-3} a={35} /><Chilli x={2} y={12} a={-14} /></g>
      {/* sambar, dal, chana, palak paneer, raita, gulab jamun */}
      <Katori x={22.5} y={43} r={10} fill="#d0641f"><g>{scatter(7, 7, 207, 22.5, 43).map((q, k) => <ellipse key={k} cx={q.x} cy={q.y} rx="1.5" ry="1" transform={`rotate(${q.a} ${q.x} ${q.y})`} fill={['#e98f3c', '#7fae4c', '#a9441a'][k % 3]} />)}<g transform="translate(23 42) scale(.3)"><CurryLeaf x={0} y={0} a={50} /></g></g></Katori>
      <Katori x={35} y={21.5} r={10} fill="#eab52f"><path d="M29 20C32 16 38 16 41 20" stroke="#f8d673" strokeWidth="1.3" fill="none" strokeLinecap="round" />{scatter(12, 7, 209, 35, 22).map((q, k) => <circle key={k} cx={q.x} cy={q.y} r=".6" fill={k % 3 ? '#6b4a1a' : '#c9371f'} />)}<g transform="translate(35 23) scale(.32)"><Coriander n={3} r={9} cx={0} cy={0} /></g></Katori>
      <Katori x={65} y={21.5} r={10} fill="#7c3b1a">{scatter(15, 7.2, 211, 65, 21.5).map((q, k) => <g key={k}><circle cx={q.x} cy={q.y + 0.3} r="1.7" fill="#8f5422" /><circle cx={q.x} cy={q.y} r="1.6" fill="#dba85c" /></g>)}<g transform="translate(65 21) scale(.32)"><Coriander n={4} r={14} cx={0} cy={0} /></g></Katori>
      <Katori x={77.5} y={43} r={10} fill="#4c7d35">{[[74, 40, 12], [80, 41, -18], [77, 46, 30], [82, 46.5, 8], [73, 45.5, -20]].map(([x, y, a], k) => <g key={k} transform={`translate(${x} ${y}) rotate(${a})`}><rect x="-1.9" y="-1.4" width="3.8" height="3.4" rx=".7" fill="#d9c790" /><rect x="-1.9" y="-1.9" width="3.8" height="3.4" rx=".7" fill="#fdf6e2" /></g>)}</Katori>
      <Katori x={25} y={66} r={8.5} fill="#fbf8ec">{scatter(12, 5.8, 213, 25, 66).map((q, k) => <rect key={k} x={q.x} y={q.y} width="1.5" height=".9" rx=".4" transform={`rotate(${q.a} ${q.x} ${q.y})`} fill={['#8fbf6a', '#c0567f', '#6b4a1a'][k % 3]} />)}</Katori>
      <Katori x={76.5} y={66} r={8} fill="#e6b45a"><Balls pts={[[74.2, 65], [79.3, 67.2]]} r={2.9} c="#8f3f1a" d="#5c230b" hi="#d08a57" /></Katori>
    </>
  ),
  paratha: () => <Plate><Bread r={29} x={46} y={54} /><rect x="38" y="46" width="12" height="10" rx="2.4" fill="#fdf0b2" transform="rotate(14 44 51)" /><Katori x={74} y={29} r={10} fill="#fffdf6"><Coriander n={2} r={4} cx={74} cy={29} /></Katori></Plate>,
  bhature: () => <Plate><Bread r={23} x={36} y={42} puffy /><Bread r={15} x={33} y={71} puffy /><Katori x={67} y={61} r={16} fill="#8b4a24">{scatter(11, 11, 6, 67, 61).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.7" fill="#dba45a" />)}</Katori><Onion x={70} y={29} r={7} /></Plate>,
  paneer: () => curry('#e2672b', '#a63e14', <><Swirl /><Cubes /></>),
  kadai: () => curry('#c2481f', '#862c10', <><Cubes />{[[48, 44, 20], [68, 40, 80], [40, 71, 130]].map(([x, y, a], i) => <rect key={i} x={x - 6} y={y - 2} width="12" height="4.4" rx="2" transform={`rotate(${a} ${x} ${y})`} fill={i % 2 ? CHILLI : '#5d9f45'} />)}</>, 4),
  dal: () => curry('#6e3420', '#43200f', <>{scatter(26, 29, 17).map((p, i) => <ellipse key={i} cx={p.x} cy={p.y} rx="3" ry="2" transform={`rotate(${p.a} ${p.x} ${p.y})`} fill={i % 3 ? '#8f4a2f' : '#532413'} />)}<Swirl c="#fbeed4" /></>, 4),
  butterchicken: () => curry('#ea7a30', '#b14c15', <><Chunks c="#f4a45c" d="#b9571d" /><Swirl /></>),
  chickencurry: () => curry('#a8401c', '#6d2409', <><Chunks c="#d98a4d" d="#7c3212" /><CurryLeaf x={50} y={47} a={40} s={0.9} /></>, 4),
  rogan: () => curry('#9c2a17', '#5f1408', <><Chunks c="#7b3f22" d="#4c200e" /><Chilli x={50} y={47} a={-20} /></>, 4),
  prawn: () => curry('#e8892f', '#ad5614', <><Prawn x={38} y={42} /><Prawn x={62} y={46} a={80} /><Prawn x={47} y={66} a={200} /><CurryLeaf x={64} y={66} a={60} s={0.8} /></>, 3),
  crab: () => curry('#c9531f', '#8a300d', <g><g stroke="#e8683a" strokeWidth="3.6" strokeLinecap="round" fill="none"><path d="M36 48L24 42M36 53L23 54M38 58L27 65M64 48L76 42M64 53L77 54M62 58L73 65" /><path d="M39 42C32 36 32 30 37 26M61 42C68 36 68 30 63 26" strokeWidth="5" /></g><ellipse cx="50" cy="52" rx="17" ry="13" fill="#b63d17" /><ellipse cx="50" cy="50" rx="17" ry="13" fill="#ee7443" /><path d="M42 47C46 44 54 44 58 47" stroke="#fbb28f" strokeWidth="2.4" fill="none" strokeLinecap="round" /></g>, 4),
  kungpao: () => curry('#8f3517', '#571a07', <><Chunks c="#c9702f" d="#6d2c0d" />{scatter(7, 24, 23).map((p, i) => <ellipse key={i} cx={p.x} cy={p.y} rx="3.4" ry="2.2" transform={`rotate(${p.a} ${p.x} ${p.y})`} fill="#f0d09a" />)}<Chilli x={49} y={48} a={30} /></>, 3),
  chillipaneer: () => curry('#a83a1a', '#6b1d08', <><Cubes c="#f7d9a0" d="#cf9a4f" /><Chilli x={49} y={46} a={35} c="#4f9a48" /><Chilli x={42} y={72} a={-25} /></>, 3),
  manchurian: () => curry('#7d351a', '#4a1b09', <Balls r={8} c="#a9562a" d="#5b270f" hi="#dc9560" pts={[[38, 40], [58, 37], [68, 54], [48, 56], [33, 60], [57, 71]]} />, 7),
  biryani: () => biryani(<>{scatter(8, 24, 9).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.8" fill={i % 2 ? '#e07a2c' : '#6fae52'} />)}<Onion x={62} y={39} /></>, 41),
  paneerbiryani: () => biryani(<Cubes c="#fdf1d3" char />, 43),
  eggbiryani: () => biryani(<><Egg x={40} y={42} a={-20} /><Egg x={61} y={49} a={30} /><Egg x={44} y={65} a={10} /></>, 45),
  chickenbiryani: () => biryani(<><g transform="translate(-6 -8) scale(1.2)"><Leg x={42} y={47} a={-24} c="#c8662f" /></g><Lemon x={63} y={68} a={-30} /></>, 47),
  muttonbiryani: () => biryani(<g transform="translate(6 6) scale(.88)"><Chunks c="#9a5530" d="#5c2a12" /></g>, 49),
  jeera: () => <Plate><Grains r={27} n={90} base="#f6f0e0" c={['#fffdf6', '#fff', '#eadfc4', '#8a6a3a']} seed={51} /><Coriander n={5} r={18} /></Plate>,
  lemonrice: () => <Plate><Grains r={27} n={90} base="#f5d44f" c={['#fdeb9a', '#f9df6c', '#e7b72c']} seed={53} />{scatter(6, 19, 7).map((p, i) => <ellipse key={i} cx={p.x} cy={p.y} rx="3" ry="2" transform={`rotate(${p.a} ${p.x} ${p.y})`} fill="#c98a45" />)}<CurryLeaf x={44} y={46} a={40} s={0.8} /><Lemon x={71} y={71} a={-40} /></Plate>,
  schezwan: () => <Bowl fill="#e07a35" dark="#a3430f"><Grains r={32} n={100} base="#e5803a" c={['#f6ab66', '#fbd2a0', '#cf5a22']} seed={55} />{scatter(9, 25, 19).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.4" fill={i % 2 ? '#6fae52' : '#c62f1a'} />)}<Chilli x={52} y={46} a={-25} /></Bowl>,
  eggrice: () => <Bowl fill="#f3dfa9" dark="#b98f3f"><Grains r={32} n={95} base="#f3dfa9" c={['#fffaf0', '#fbeecb', '#e2bd6c']} seed={57} />{scatter(8, 24, 13).map((p, i) => <path key={i} transform={`translate(${p.x} ${p.y}) rotate(${p.a})`} d="M-4 0C-4-3 0-4 3-2 6 0 3 4 0 3-2 3-4 2-4 0Z" fill="#f6b92e" />)}<Coriander n={6} r={26} /></Bowl>,
  noodles: () => <Bowl fill="#e2aa52" dark="#a86d1f"><g fill="none" strokeLinecap="round" strokeWidth="3">{[31, 27, 23, 19, 15, 11, 7].map((r, i) => <circle key={r} cx={50 + (i % 3) - 1} cy={51 + (i % 2)} r={r} stroke={i % 2 ? '#f6d595' : '#cf913a'} strokeDasharray={`${r * 4.4} ${r * 0.7}`} transform={`rotate(${i * 67} 50 51)`} />)}</g>{[[36, 40, 30], [62, 37, -20], [66, 60, 60], [41, 66, 100], [52, 52, 10]].map(([x, y, a], i) => <rect key={i} x={x - 6} y={y - 1.4} width="12" height="2.8" rx="1.4" transform={`rotate(${a} ${x} ${y})`} fill={['#e0642c', '#6fae52', CHILLI, '#6fae52', '#e0642c'][i]} />)}</Bowl>,
  roll: () => <Plate>{[[-9, 0], [11, 6]].map(([dx, dy], i) => <g key={i} transform={`translate(${50 + dx} ${50 + dy}) rotate(-32)`}><rect x="-29" y="-7" width="58" height="17" rx="8" fill="#b97a31" /><rect x="-29" y="-9" width="58" height="17" rx="8" fill="#ecc583" /><path d="M-29 0A8 8.5 0 0 1-21-9H1L-6 8H-21A8 8.5 0 0 1-29 0Z" fill="#fffdf6" /><circle cx="24" cy="-.5" r="6.4" fill="#a94a1e" /><circle cx="22.6" cy="-2" r="2" fill="#6fae52" /><circle cx="26" cy="1.4" r="1.8" fill="#f0a35c" /></g>)}<Lemon x={74} y={25} a={20} /></Plate>,
  salad: () => <Bowl fill="#9cc873" dark="#5b8f3c">{scatter(16, 27, 61).map((p, i) => <path key={i} transform={`translate(${p.x} ${p.y}) rotate(${p.a * 2}) scale(1.9)`} d="M0-4.4C3.4-3 3.4 1 0 4-3.4 1-3.4-3 0-4.4Z" fill={i % 3 ? '#5da04a' : '#7fbd5e'} />)}<Cubes c="#f7c885" d="#cf8a3c" char /><circle cx="50" cy="45" r="4.4" fill="#e2442c" /></Bowl>,
  quinoa: () => <Bowl fill="#e9d9ae" dark="#a98e4e">{scatter(80, 31, 63).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="1.8" fill={['#fff6dd', '#d9bf82', '#b0653f'][i % 3]} />)}{[[36, 40], [63, 44], [47, 65]].map(([x, y], i) => <g key={i}><circle cx={x} cy={y} r="6.4" fill="#d7ecc0" stroke="#5da04a" strokeWidth="1.8" /></g>)}{[[54, 34], [33, 58], [65, 62]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4.2" fill="#e2442c" />)}<Coriander n={6} r={25} /></Bowl>,
  sprouts: () => <Bowl fill="#c5d58a" dark="#7f9440">{scatter(26, 28, 65).map((p, i) => <g key={i} transform={`translate(${p.x} ${p.y}) rotate(${p.a * 2})`}><path d="M0 0C4-3 7-1 8 2" stroke="#fbf8e6" strokeWidth="1.7" fill="none" strokeLinecap="round" /><circle r="2.7" fill="#7da544" /></g>)}{[[38, 40], [62, 40], [50, 64]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4" fill="#e2442c" />)}<Lemon x={62} y={61} a={-30} /></Bowl>,
  chickenbowl: () => <Bowl fill="#f3ead2" dark="#b5a06a"><Grains r={32} n={70} base="#f3ead2" c={['#fff', '#e3d3a5']} seed={67} /><path d="M50 50L18 41A33 33 0 0 1 40 19Z" fill="#6fae52" /><path d="M50 50L42 82A33 33 0 0 1 19 62Z" fill="#e58a2e" />{[0, 1, 2, 3].map((i) => <g key={i} transform={`translate(${57 + i * 4.6} ${34 + i * 9}) rotate(-16)`}><rect x="-13" y="-4" width="26" height="9" rx="4.4" fill="#a5602a" /><rect x="-13" y="-5.4" width="26" height="9" rx="4.4" fill="#e0a05a" /><path d="M-6-3L-3 1M1-3L4 1" stroke="#7a4216" strokeWidth="1.8" strokeLinecap="round" /></g>)}</Bowl>,
  panipuri: () => <Plate><Balls r={9.5} c="#e5ab58" d="#ad7027" hi="#f9dba3" pts={[[29, 36], [50, 24], [71, 36], [27, 60], [73, 60], [40, 77], [61, 77]]} /><Katori x={50} y={51} r={12} fill="#5b9b4c"><Coriander n={3} r={6} cx={50} cy={51} /></Katori></Plate>,
  bhel: () => <Bowl fill="#eccb8c" dark="#a9772c">{scatter(54, 30, 71).map((p, i) => <ellipse key={i} cx={p.x} cy={p.y} rx="3.1" ry="2.1" transform={`rotate(${p.a} ${p.x} ${p.y})`} fill={['#fff6df', '#f7e2b4', '#fff6df', '#dba04a'][i % 4]} />)}{scatter(10, 25, 73).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.3" fill={i % 2 ? '#e2442c' : '#b5507e'} />)}<Coriander n={8} r={26} /></Bowl>,
  pavbhaji: () => <Plate><Bun x={33} y={34} s={0.95} /><Bun x={34} y={66} s={0.95} /><Katori x={66} y={52} r={17} fill="#d9571f"><rect x="61" y="46" width="10" height="9" rx="2" fill="#fdf0b2" transform="rotate(12 66 50)" /><Coriander n={5} r={12} cx={66} cy={53} /></Katori><Onion x={64} y={22} r={5.5} /></Plate>,
  vadapav: () => <Plate><g transform="translate(47 51)"><rect x="-26" y="2" width="52" height="19" rx="9" fill="#b8712c" /><rect x="-26" y="1" width="52" height="17" rx="8" fill="#e2a04d" /><circle cy="-3" r="17" fill="#a9661c" /><circle cy="-5" r="17" fill="#e0962f" />{scatter(7, 12, 4, 0, -5).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="1.7" fill="#b87320" />)}<path d="M-26-9C-26-25 26-25 26-9 26-5 15-7 0-7S-26-5-26-9Z" fill="#e8ab5b" /><path d="M-14-16C-6-20 6-20 13-16" stroke="#f9d79c" strokeWidth="2.6" fill="none" strokeLinecap="round" /></g><Chilli x={74} y={72} a={-40} c="#4f9a48" /></Plate>,
  dabeli: () => <Plate><Bun x={49} y={50} s={1.75} />{scatter(12, 14, 81, 49, 48).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2" fill={['#c62f3a', '#f3dc8e', '#2f7a4c'][i % 3]} />)}<Chilli x={75} y={74} a={-40} c="#4f9a48" /></Plate>,
  fish: () => <Plate><g transform="rotate(-20 50 50)"><path d="M12 52C22 32 54 30 72 47L88 36C86 46 86 56 88 66L72 57C54 74 22 72 12 52Z" fill="#8d4312" /><path d="M12 50C22 30 54 28 72 45L88 34C86 44 86 54 88 64L72 55C54 72 22 70 12 50Z" fill="#d9822f" /><path d="M34 38L42 62M45 35L53 62M56 36L62 58" stroke="#7f390d" strokeWidth="2.6" strokeLinecap="round" /><circle cx="22" cy="47" r="2.4" fill="#3b1a06" /></g><Lemon x={71} y={74} a={-30} /><Onion x={28} y={24} r={6} /></Plate>,
  gulab: () => <Bowl fill="#f0c670" dark="#b67a22"><Balls r={11.5} c="#8f3f1a" d="#5c230b" hi="#d08a57" pts={[[38, 40], [62, 43], [48, 64]]} />{scatter(9, 24, 83).map((p, i) => <rect key={i} x={p.x} y={p.y} width="3.6" height="1.7" rx=".8" transform={`rotate(${p.a} ${p.x} ${p.y})`} fill="#7fb55a" />)}</Bowl>,
  rasmalai: () => <Bowl fill="#fbedc0" dark="#d9b964"><Balls r={12} c="#fffbec" d="#e2c987" hi="#fff" pts={[[38, 41], [63, 44], [47, 65]]} />{scatter(12, 25, 87).map((p, i) => <rect key={i} x={p.x} y={p.y} width="4" height="1.6" rx=".8" transform={`rotate(${p.a} ${p.x} ${p.y})`} fill={i % 3 ? '#7fb55a' : '#d9622a'} />)}</Bowl>,
  custard: () => <Bowl fill="#f8dc7e" dark="#cf9f35">{[[37, 40, '#d6354a'], [60, 36, '#8dbf4f'], [66, 56, '#d6354a'], [45, 58, '#f49a2f'], [56, 70, '#8dbf4f'], [32, 60, '#5b3a86']].map(([x, y, c], i) => <g key={i}><circle cx={x as number} cy={y as number} r="6" fill={c as string} /><path d={`M${(x as number) - 3} ${(y as number) - 2}A4 4 0 0 1 ${x} ${(y as number) - 4}`} stroke="#fff" strokeOpacity=".7" strokeWidth="1.5" fill="none" strokeLinecap="round" /></g>)}</Bowl>,
  brownie: () => <Plate>{[[40, 42, -14], [58, 60, 10]].map(([x, y, a], i) => <g key={i} transform={`translate(${x} ${y}) rotate(${a})`}><rect x="-16" y="-11" width="32" height="28" rx="4" fill="#3a1a0b" /><rect x="-16" y="-15" width="32" height="28" rx="4" fill="#6b3418" /><path d="M-10-8L-3-4M4-9L9-3M-7 5L0 2M6 7L10 4" stroke="#925029" strokeWidth="2" strokeLinecap="round" /></g>)}<circle cx="71" cy="33" r="5" fill={CHILLI} /></Plate>,
  chikki: () => <Plate>{[[37, 38, -10], [62, 42, 12], [47, 65, 4]].map(([x, y, a], i) => <g key={i} transform={`translate(${x} ${y}) rotate(${a})`}><rect x="-13" y="-9" width="26" height="22" rx="3" fill="#8d4d14" /><rect x="-13" y="-11" width="26" height="22" rx="3" fill="#cf8630" />{scatter(8, 9, 90 + i, 0, 0).map((p, j) => <ellipse key={j} cx={p.x} cy={p.y} rx="3" ry="2.1" transform={`rotate(${p.a} ${p.x} ${p.y})`} fill="#f5dba6" />)}</g>)}</Plate>,
  plate: () => <Plate><circle cx="50" cy="50" r="25" fill={RIM} /><circle cx="50" cy="48.5" r="25" fill={STEEL} /><circle cx="50" cy="48" r="4.6" fill={EDGE} /><path d="M33 42A20 20 0 0 1 43 31" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" /></Plate>,
};

// First match wins, so the specific names come before the general ones.
const RULES: [RegExp, string][] = [
  [/mysore/i, 'mysore'], [/dosa/i, 'dosa'], [/idli/i, 'idli'], [/vada pav/i, 'vadapav'], [/vada/i, 'vada'], [/upma/i, 'upma'], [/khichdi/i, 'khichdi'], [/thali/i, 'thali'],
  [/paratha/i, 'paratha'], [/bhature/i, 'bhature'], [/paneer biryani/i, 'paneerbiryani'], [/egg biryani/i, 'eggbiryani'], [/mutton biryani/i, 'muttonbiryani'], [/chicken biryani/i, 'chickenbiryani'], [/biryani/i, 'biryani'],
  [/kadai/i, 'kadai'], [/chilli paneer/i, 'chillipaneer'], [/paneer tikka salad/i, 'salad'], [/paneer/i, 'paneer'], [/butter chicken/i, 'butterchicken'], [/kung pao/i, 'kungpao'], [/rogan/i, 'rogan'], [/kathi|roll/i, 'roll'],
  [/chicken bowl/i, 'chickenbowl'], [/chicken/i, 'chickencurry'], [/dal/i, 'dal'], [/prawn/i, 'prawn'], [/crab/i, 'crab'], [/fish/i, 'fish'], [/manchurian/i, 'manchurian'], [/noodle/i, 'noodles'],
  [/schezwan/i, 'schezwan'], [/egg fried/i, 'eggrice'], [/lemon rice/i, 'lemonrice'], [/rice/i, 'jeera'], [/quinoa/i, 'quinoa'], [/sprouts/i, 'sprouts'], [/salad/i, 'salad'],
  [/pani puri/i, 'panipuri'], [/bhel/i, 'bhel'], [/pav bhaji/i, 'pavbhaji'], [/dabeli/i, 'dabeli'], [/gulab/i, 'gulab'], [/rasmalai/i, 'rasmalai'], [/custard/i, 'custard'], [/brownie/i, 'brownie'], [/chikki/i, 'chikki'],
];
export const artFor = (name: string) => RULES.find(([re]) => re.test(name))?.[1] ?? 'plate';

// Real photos (Wikimedia Commons, credited on /photo-credits.html), one per dish in
// the dataset. The drawings above stay as the fallback for a name without a photo.
const PHOTOS = new Set(['aloo-paratha', 'bhel-puri', 'butter-chicken', 'chettinad-chicken', 'chicken-kathi-roll', 'chilli-paneer', 'chocolate-brownie', 'chole-bhature', 'crab-masala', 'dabeli', 'dal-makhani', 'egg-biryani', 'egg-fried-rice', 'fish-fry', 'fruit-custard', 'grilled-chicken-bowl', 'gulab-jamun', 'hyderabadi-chicken-biryani', 'idli-sambar', 'jeera-rice', 'kadai-paneer', 'kung-pao-chicken', 'lemon-rice', 'masala-dosa', 'medu-vada', 'millet-khichdi', 'mutton-biryani', 'mysore-masala-dosa', 'paneer-biryani', 'paneer-butter-masala', 'paneer-tikka-salad', 'pani-puri', 'pav-bhaji', 'peanut-chikki', 'prawn-curry', 'quinoa-salad', 'rasmalai', 'rava-upma', 'rogan-josh', 'schezwan-fried-rice', 'sprouts-chaat', 'vada-pav', 'veg-dum-biryani', 'veg-hakka-noodles', 'veg-manchurian', 'veg-thali']);
export const baseName = (name: string) => name.replace(/ \((Regular|Large|Special|Combo)\)$/, '');
const slugOf = (name: string) => baseName(name).toLowerCase().replace(/[^a-z]+/g, '-');

export const DishArt = memo(function DishArt({ name, size = 56, className = '' }: { name: string; size?: number; className?: string }) {
  const [broken, setBroken] = useState(false);
  const slug = slugOf(name);
  if (PHOTOS.has(slug) && !broken) return <img className={`dish-art photo ${className}`} src={`/dishes/${slug}.webp`} width={size} height={size} alt="" decoding="async" onError={() => setBroken(true)} />;
  return <svg className={`dish-art ${className}`} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">{ART[artFor(name)]()}</svg>;
});

// The thali cut out of its photo, for the green table.
export const Thali = ({ className = '' }: { className?: string }) => <img className={`thali ${className}`} src="/dishes/thali-cut.webp" width={950} height={744} alt="" />;

// Spice 0–5, printed as chillies the way Indian menus do.
export function Spice({ level }: { level: number }) {
  return (
    <span className="spice" role="img" aria-label={level ? `Spice ${level} out of 5` : 'Not spicy'}>
      {[1, 2, 3, 4, 5].map((i) => <svg key={i} width="8" height="13" viewBox="0 0 8 13" aria-hidden="true" className={i <= level ? 'on' : ''}><path d="M4 2.6C6.6 3 7 6 5.6 8.6 4.8 10.2 3.4 11.8 1.6 12.4 2.4 10.4 1 8.8 1.2 6 1.4 4 2.4 2.6 4 2.6Z" /><path d="M4 2.8C4 1.8 4.4 1 5.2.6" className="stem" /></svg>)}
    </span>
  );
}
