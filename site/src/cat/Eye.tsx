import { useId } from "react";

interface Props {
  side: "left" | "right";
  className?: string;
}

const SHAPE = "M8 58C26 18 86-2 132 20c34 17 50 56 62 94-34 18-86 24-124 10C36 111 16 86 8 58Z";

// Drawn as the cat's right eye (on the viewer's left) and mirrored for the other one.
// src/cat/brain.ts moves the parts by their data-part names.
export function Eye({ side, className = "" }: Props) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg
      viewBox="0 0 200 140"
      aria-hidden="true"
      data-eye={side}
      className={`eye ${className}`}
      style={side === "right" ? { transform: "scaleX(-1)" } : undefined}
    >
      <defs>
        <clipPath id={`${id}c`}>
          <path d={SHAPE} />
        </clipPath>
        <radialGradient id={`${id}g`} cx="50%" cy="54%" r="58%">
          <stop offset="0" stopColor="#f6f27a" />
          <stop offset="0.55" stopColor="#c9dc3c" />
          <stop offset="0.86" stopColor="#6fa32b" />
          <stop offset="1" stopColor="#3b641d" />
        </radialGradient>
      </defs>
      <g clipPath={`url(#${id}c)`}>
        <rect width="200" height="140" fill={`url(#${id}g)`} />
        <g data-part="pupil">
          <g stroke="#6f8f1f" strokeWidth="1.6" opacity="0.5">
            {Array.from({ length: 28 }, (_, i) => {
              const a = (i / 28) * Math.PI * 2;
              const from = 52 + (i % 3) * 5;
              const to = 80 + (i % 4) * 6;
              const at = (r: number, f: (n: number) => number, c: number) => (c + f(a) * r).toFixed(1);
              return (
                <line
                  key={i}
                  x1={at(from, Math.cos, 100)}
                  y1={at(from, Math.sin, 72)}
                  x2={at(to, Math.cos, 100)}
                  y2={at(to, Math.sin, 72)}
                />
              );
            })}
          </g>
          <ellipse data-part="slit" cx="100" cy="72" rx="18" ry="47" fill="#1c0a08" />
        </g>
        <path d="M-10-20H210V38C150 8 60 6-10 66Z" fill="#2b130c" opacity="0.28" />
        <g data-part="shine" fill="#fffdf2">
          <ellipse cx="78" cy="42" rx="14" ry="11" />
          <circle cx="126" cy="98" r="5.5" opacity="0.85" />
        </g>
        <g data-part="lower">
          <path d="M-20 128C40 146 150 150 220 112V260H-20Z" fill="#e27a1e" stroke="#2b130c" strokeWidth="6" />
        </g>
        <g data-part="upper">
          <path d="M-30-160H230V20C150-6 60-4-30 34Z" fill="#e27a1e" stroke="#2b130c" strokeWidth="8" />
        </g>
      </g>
      <path d={SHAPE} fill="none" stroke="#2b130c" strokeWidth="8" strokeLinejoin="round" />
    </svg>
  );
}
