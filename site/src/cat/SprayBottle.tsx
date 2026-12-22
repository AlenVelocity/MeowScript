interface Props {
  ready: boolean;
  onSpray: () => void;
}

/** Stop, as every cat owner knows it. */
export function SprayBottle({ ready, onSpray }: Props) {
  return (
    <button type="button" className="bottle" data-ready={ready} onClick={onSpray} aria-keyshortcuts="Escape">
      <svg viewBox="0 0 124 200" aria-hidden="true">
        <g stroke="#2b130c" strokeWidth="6" strokeLinejoin="round" strokeLinecap="round">
          <path d="M56 66H88V92C88 98 116 106 116 130V182C116 191 109 197 100 197H46C37 197 30 191 30 182V130C30 106 56 98 56 92Z" fill="#dff6fb" />
          <path d="M33 140C52 133 64 148 82 141S108 138 113 141V182C113 190 108 194 100 194H46C38 194 33 190 33 182Z" fill="#7ccbe6" stroke="none" />
          <path d="M50 48H94V70H50Z" fill="#fffaf0" />
          <path className="trigger" d="M52 60C38 64 34 76 36 92" fill="none" strokeWidth="11" />
          <path d="M22 18H88C104 18 110 34 104 52H46L40 38H22Z" fill="#f28a26" />
          <path data-nozzle d="M8 20H24V36H8Z" fill="#fffaf0" />
        </g>
        <rect x="36" y="112" width="74" height="42" rx="8" fill="#fffaf0" stroke="#2b130c" strokeWidth="5" />
      </svg>
      <b>Stop</b>
    </button>
  );
}
