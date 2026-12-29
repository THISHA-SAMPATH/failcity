import { memo } from "react";

const homes = 48;
// Roofs of a small town, always the same ones.
const roof = (i: number) => 6 + ((i * 7) % 5) * 2;
// Homes go dark here and there, not from one end.
const order = Array.from({ length: homes }, (_, i) => (i * 29) % homes);

/** Every home with light stands for its share of the people still here. */
const Homes = memo(function Homes({ lit }: { lit: number }) {
  return (
    <svg className="homes" viewBox={`0 0 ${String(homes * 10)} 24`} preserveAspectRatio="none">
      {order.map((o, i) => (
        <g key={i} transform={`translate(${String(i * 10)} 0)`}>
          <rect y={24 - 8 - roof(i)} width="10.5" height="24" className="home" />
          <rect x="3.5" y={24 - 4 - roof(i)} width="3.5" height="4.5" className={o < lit ? "lamp" : "off"} />
        </g>
      ))}
    </svg>
  );
});

/**
 * The sky behind the city. The moon is the clock: it rises when the match
 * begins and sets when it ends. It takes a step each second, because more
 * would cost a slow phone time and nobody would see it.
 */
export const Sky = memo(
  function Sky({ passed, lit }: { passed: number; lit: number }) {
    const height = 1 - (2 * passed - 1) ** 2;
    return (
      <div className="sky" aria-hidden="true">
        <svg className="path" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d="M0 100Q50 -100 100 100" />
        </svg>
        <i className="moon" style={{ left: `${String(passed * 100)}%`, bottom: `${String(height * 100)}%` }} />
        <Homes lit={Math.ceil(lit * homes)} />
      </div>
    );
  },
  (a, b) => Math.round(a.passed * 600) === Math.round(b.passed * 600) && Math.ceil(a.lit * homes) === Math.ceil(b.lit * homes),
);
