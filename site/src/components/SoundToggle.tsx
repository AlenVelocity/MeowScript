"use client";

import { useSound } from "@/lib/voice";

export function SoundToggle() {
  const [on, setOn] = useSound();
  return (
    <button type="button" aria-pressed={on} onClick={() => setOn(!on)}>
      Sound <span aria-hidden="true">{on ? "on" : "off"}</span>
    </button>
  );
}
