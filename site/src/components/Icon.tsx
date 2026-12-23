const paths = {
  play: <path d="M5 3.2v9.6L13 8z" fill="currentColor" stroke="none" />,
  stop: <rect x="3.6" y="3.6" width="8.8" height="8.8" rx="1.6" fill="currentColor" stroke="none" />,
  up: <path d="m3.5 10 4.5-4.5L12.5 10" />,
  down: <path d="M3.5 6 8 10.5 12.5 6" />,
  sound: <path d="M2.5 6v4h2.6L8.6 13V3L5.1 6zM11 5.6a3.4 3.4 0 0 1 0 4.8M12.9 3.8a6 6 0 0 1 0 8.4" />,
  mute: <path d="M2.5 6v4h2.6L8.6 13V3L5.1 6zM11.2 6.2l3.4 3.6M14.6 6.2l-3.4 3.6" />,
} as const;

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name]}
    </svg>
  );
}
