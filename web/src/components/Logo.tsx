export function Sprig({ size = 26, dark = false }: { size?: number; dark?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill={dark ? '#F4B400' : '#183A2B'} />
      <path d="M16 27V9" stroke={dark ? '#183A2B' : '#F4B400'} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M16 15c-4.5 0-7-2.6-7.2-6.8C13 8.3 15.7 10.6 16 15Zm0 5c4.5 0 7-2.6 7.2-6.8-4.2.1-6.9 2.4-7.2 6.8Z" fill={dark ? '#183A2B' : '#F4B400'} />
    </svg>
  );
}

export function Logo({ dark = false, sub }: { dark?: boolean; sub?: string }) {
  return (
    <span className="logo" style={{ display: 'inline-flex', alignItems: 'center', gap: 9, whiteSpace: 'nowrap', fontWeight: 700, fontSize: 19, letterSpacing: '-0.02em', fontVariationSettings: '"wdth" 85' }}>
      <Sprig dark={dark} />
      <span>twiggy{sub ? <span style={{ fontWeight: 400, opacity: 0.7 }}> {sub}</span> : null}</span>
    </span>
  );
}
