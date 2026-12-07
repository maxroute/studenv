/**
 * The art on a "Jump back in" cover: one composition per kind of thing, drawn
 * over its colour. Each card shifts its own copy, so neighbours don't look stamped.
 */
export type CoverKind = "Page" | "Board" | "PDF" | "Video" | "Link";

const INK = "rgba(20, 16, 10, 0.55)";
const LIGHT = "rgba(255, 255, 255, 0.55)";
const FAINT = "rgba(255, 255, 255, 0.24)";

/** A steady number from a card's key, so its art is the same every visit. */
function seedOf(key: string): number {
  let seed = 0;
  for (let index = 0; index < key.length; index += 1) seed = (seed * 31 + key.charCodeAt(index)) >>> 0;
  return seed;
}

const SHAPES: Record<CoverKind, (n: number) => React.ReactNode> = {
  // Torn-off lines of writing beside a rising sun.
  Page: (n) => (
    <>
      <circle cx={130 + (n % 30)} cy={26 + (n % 18)} r={30} fill={LIGHT} />
      {[0, 1, 2, 3].map((line) => (
        <rect key={line} x={18} y={30 + line * 14} width={54 + ((n >> (line * 3)) % 56)} height={5} rx={2.5} fill={line % 2 ? FAINT : INK} />
      ))}
      <path d={`M0 92 Q ${50 + (n % 40)} 62 110 82 T 180 70 V 92 Z`} fill={FAINT} />
    </>
  ),
  // Ideas joined up.
  Board: (n) => {
    const points = [
      [30, 28 + (n % 20)],
      [84 + (n % 24), 62],
      [136, 24 + ((n >> 3) % 22)],
      [158, 70],
    ];
    return (
      <>
        <polyline points={points.map((point) => point.join(",")).join(" ")} fill="none" stroke={INK} strokeWidth={2.5} strokeDasharray="5 5" />
        <rect x={points[0][0] - 17} y={points[0][1] - 12} width={34} height={24} rx={7} fill={LIGHT} />
        <circle cx={points[1][0]} cy={points[1][1]} r={17} fill={INK} />
        <path d={`M${points[2][0]} ${points[2][1] - 17} l17 30 h-34 Z`} fill={LIGHT} />
        <circle cx={points[3][0]} cy={points[3][1]} r={9} fill={FAINT} />
      </>
    );
  },
  // Sheets fanned over arches.
  PDF: (n) => (
    <>
      {[58, 42, 26].map((radius, index) => (
        <circle key={radius} cx={150 - (n % 26)} cy={96} r={radius} fill="none" stroke={index % 2 ? INK : LIGHT} strokeWidth={7} />
      ))}
      {[0, 1, 2].map((sheet) => (
        <rect key={sheet} x={24 + sheet * 13} y={18 + sheet * 5} width={40} height={54} rx={5} fill={sheet === 2 ? LIGHT : FAINT} transform={`rotate(${sheet * 8 - 10 + (n % 7)} 48 48)`} />
      ))}
    </>
  ),
  // Rings of sound around a play shape.
  Video: (n) => {
    const x = 66 + (n % 50);
    return (
      <>
        {[62, 44, 28].map((radius) => (
          <circle key={radius} cx={x} cy={46} r={radius} fill="none" stroke={FAINT} strokeWidth={6} />
        ))}
        <path d={`M${x - 9} 30 L${x + 18} 46 L${x - 9} 62 Z`} fill={INK} />
        {[0, 1, 2, 3, 4].map((bar) => (
          <rect key={bar} x={142 + bar * 7} y={70 - ((n >> bar) % 30)} width={4} height={14 + ((n >> bar) % 30)} rx={2} fill={LIGHT} />
        ))}
      </>
    );
  },
  // Two things linked, with a scatter of dots.
  Link: (n) => (
    <>
      <circle cx={72 + (n % 16)} cy={46} r={28} fill="none" stroke={INK} strokeWidth={10} />
      <circle cx={108 + (n % 16)} cy={46} r={28} fill="none" stroke={LIGHT} strokeWidth={10} />
      {[0, 1, 2, 3, 4, 5].map((dot) => (
        <circle key={dot} cx={12 + ((n >> dot) % 160)} cy={10 + ((n >> (dot + 4)) % 74)} r={3.5} fill={FAINT} />
      ))}
    </>
  ),
};

export function CoverArt({ kind, seedKey }: { kind: CoverKind; seedKey: string }) {
  return (
    <svg viewBox="0 0 180 92" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {SHAPES[kind](seedOf(seedKey))}
    </svg>
  );
}
