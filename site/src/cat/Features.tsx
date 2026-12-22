import { Eye } from "./Eye";
import type { Head } from "./small-head";

/** Eyes and nose for a head painted by paintHead, inside a parent that is `width` by `height` units. */
export function Features({ head, width, height }: { head: Head; width: number; height: number }) {
  const { x, y, r } = head;
  const k = r / 92;
  const eye = (dx: number): React.CSSProperties => ({
    left: `${((x + dx * k) / width) * 100}%`,
    top: `${((y - 26 * k) / height) * 100}%`,
    width: `${((61 * k) / width) * 100}%`,
  });
  return (
    <>
      <div className="small-eye" style={eye(-37)}>
        <Eye side="left" />
      </div>
      <div className="small-eye" style={eye(37)}>
        <Eye side="right" />
      </div>
      <svg className="small-nose" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <path
          transform={`translate(${x} ${y}) scale(${k})`}
          d="M0 34c-9 0-17-9-17-14 0-6 34-6 34 0 0 5-8 14-17 14Zm0 0v9m0 0c-4 8-14 9-20 4m20-4c4 8 14 9 20 4"
          fill="#f58ea2"
          stroke="#2b130c"
          strokeWidth="4"
          strokeLinecap="round"
        />
      </svg>
    </>
  );
}
