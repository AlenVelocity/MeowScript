/** The cat's skull from the front, drawn into a 200 by 200 box. Goes inside an <svg>. */
export function Skull() {
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      <g className="bone" data-part="jaw">
        <path d="M58 150C62 178 80 194 100 194S138 178 142 150L128 158C124 170 114 176 100 176S76 170 72 158Z" />
        <path d="M78 166L82 146 90 168ZM122 166L118 146 110 168Z" />
      </g>
      <path
        className="bone"
        d="M100 8C144 6 170 32 173 70 188 78 194 96 185 112 176 127 160 128 151 133 146 148 139 158 128 162H72C61 158 54 148 49 133 40 128 24 127 15 112 6 96 12 78 27 70 30 32 56 6 100 8Z"
      />
      <path className="bone" d="M70 158L78 186 90 160ZM130 158L122 186 110 160Z" />
      <path className="bone-line" d="M94 160V168M100 160V169M106 160V168M100 14V46M84 52C92 46 108 46 116 52" />
      <g className="hole">
        <ellipse cx="61" cy="90" rx="27" ry="29" transform="rotate(-14 61 90)" />
        <ellipse cx="139" cy="90" rx="27" ry="29" transform="rotate(14 139 90)" />
        <path d="M100 138C90 138 84 128 88 121 92 115 108 115 112 121 116 128 110 138 100 138Z" />
      </g>
    </g>
  );
}
