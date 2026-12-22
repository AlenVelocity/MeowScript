"use client";

import { useSound } from "@/cat/voice";

export function SoundToggle() {
  const [on, setOn] = useSound();
  return (
    <button type="button" aria-pressed={on} onClick={() => setOn(!on)} className="sound-toggle" title={on ? "Mute the cat" : "Let the cat make noise"}>
      <span className="sr-only">Sound</span>
      <svg viewBox="0 0 28 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 9.5V14.5H7L13 19.5V4.5L7 9.5Z" fill="currentColor" />
        {on ? <path d="M17.5 8.5Q20 12 17.5 15.5M21.5 5.5Q26 12 21.5 18.5" /> : <path d="M18 9L24 15M24 9L18 15" />}
      </svg>
    </button>
  );
}
