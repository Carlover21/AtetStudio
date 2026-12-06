// The Atet Studio mark and the project tints: the few brand decisions the screens share.

export const PRODUCT_NAME = "Atet Studio";

/** The logo: a kitchen cabinet front (two doors and a plinth) with an accent handle. `tile` puts it on the light
 *  rounded app-icon tile; otherwise the glyph takes the current text colour. */
export function BrandMark({ size = 28, tile = false, className }: { size?: number; tile?: boolean; className?: string }) {
  const glyph = tile ? "#2a2a2e" : "currentColor";
  return (
    <svg width={size} height={size} viewBox="0 0 200 200" aria-hidden="true" className={className}>
      {tile && <rect width="200" height="200" rx="46" fill="#f2f2f5" />}
      <rect x="40" y="38" width="56" height="104" rx="10" fill={glyph} />
      <rect x="104" y="38" width="56" height="104" rx="10" fill={glyph} />
      <rect x="40" y="150" width="120" height="14" rx="7" fill={glyph} />
      <rect x="84" y="78" width="8" height="28" rx="4" fill="#e08a2e" />
      <rect x="108" y="78" width="8" height="28" rx="4" fill="#e08a2e" />
    </svg>
  );
}

/** One of the six tints, chosen from the slug so a project keeps its colour everywhere. */
export function tintFor(seed: string): { n: number; bg: string; frame: string } {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const n = (h % 6) + 1;
  return { n, bg: `var(--tint-${n})`, frame: `var(--tint-${n}f)` };
}
