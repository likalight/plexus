/**
 * Plexus's backdrop: a field of contour lines, like a topographic map of two hills
 * (two people, one terrain). Generated, deterministic, pure SVG.
 */
const W = 1200, H = 640, LINES = 42;

function height(x: number, y: number) {
  const hill = (cx: number, cy: number, r: number, h: number) => h * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * r * r));
  return hill(380, 360, 190, 1) + hill(820, 300, 230, 1.15) + 0.08 * Math.sin(x / 70) * Math.cos(y / 90);
}

function paths() {
  const out: { d: string; o: number }[] = [];
  for (let i = 0; i < LINES; i++) {
    const base = (i / (LINES - 1)) * (H + 160) - 80;
    let d = "";
    for (let x = -20; x <= W + 20; x += 12) {
      const y = base - height(x, base) * 120;
      d += `${x === -20 ? "M" : "L"}${x.toFixed(0)} ${y.toFixed(1)} `;
    }
    const peak = Math.max(...Array.from({ length: 100 }, (_, k) => height((k / 99) * W, base)));
    out.push({ d, o: 0.12 + Math.min(peak, 1.2) * 0.45 });
  }
  return out;
}
const P = paths();

export function ContourField({ className = "" }: { className?: string }) {
  return (
    <svg className={className} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <radialGradient id="cf-glow" cx="55%" cy="55%" r="60%">
          <stop offset="0" stopColor="#c6f432" stopOpacity="0.22" />
          <stop offset="1" stopColor="#c6f432" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width={W} height={H} fill="#050505" />
      <rect width={W} height={H} fill="url(#cf-glow)" />
      {P.map((p, i) => <path key={i} d={p.d} fill="none" stroke="#c6f432" strokeOpacity={p.o} strokeWidth="1" />)}
    </svg>
  );
}
