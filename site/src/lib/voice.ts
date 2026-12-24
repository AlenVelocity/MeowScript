// The cat and the world it falls through. All recordings (art/sounds.sh, and the credits page), and nobody downloads them
// until sound is turned on. The choice is remembered on this device.

import { useEffect, useSyncExternalStore } from "react";
import { at } from "./early";

const KEY = "meowscript.sound";
const listeners = new Set<() => void>();
let on: boolean | null = null;

function read(): boolean {
  if (on === null) {
    try {
      on = window.localStorage.getItem(KEY) === "on";
    } catch {
      on = false;
    }
  }
  return on;
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

function setSound(value: boolean): void {
  on = value;
  try {
    window.localStorage.setItem(KEY, value ? "on" : "off");
  } catch {
    // Not remembered, then.
  }
  listeners.forEach((notify) => notify());
  volume();
  if (value) return voice.meow();
  silenceOutside();
  voice.quiet();
  if (shared) saying?.gain.setTargetAtTime(0, shared.ctx.currentTime, 0.02);
}

export function useSound(): [boolean, (value: boolean) => void] {
  useEffect(() => {
    // A saved preference still needs a gesture in a fresh tab.
    const unlock = () => {
      if (read() && shared?.ctx.state !== "running") audio();
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    window.addEventListener("touchend", unlock);
    document.addEventListener("visibilitychange", volume);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener("touchend", unlock);
      document.removeEventListener("visibilitychange", volume);
      silenceOutside();
    };
  }, []);
  return [useSyncExternalStore(subscribe, read, () => false), setSound];
}

interface Audio {
  ctx: AudioContext;
  out: GainNode;
  takes: Map<string, Promise<AudioBuffer | null>>;
}

let shared: Audio | null = null;
let purring: { gain: GainNode; source: AudioBufferSourceNode; end: number } | null = null;
let saying: GainNode | null = null;
let lastMeow = -Infinity;
/** How often it has been told to be quiet. Anything asked for before the last time stays unsaid. */
let hushed = 0;
let take = 0;

const MEOWS = ["meow-1", "meow-2", "meow-3", "meow-4"];

function recording({ ctx, takes }: Audio, name: string): Promise<AudioBuffer | null> {
  let take = takes.get(name);
  if (!take) {
    take = fetch(at(`/sound/${name}.mp3`))
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${name}: ${r.status}`))))
      .then((bytes) => ctx.decodeAudioData(bytes))
      .catch(() => {
        // It can be asked for again.
        takes.delete(name);
        return null;
      });
    takes.set(name, take);
  }
  return take;
}

/** Plays one, a little higher or lower each time. It has one mouth, so whatever it was saying is over. */
function play(name: string, volume: number, rate = 0.96 + Math.random() * 0.09, effect = false): void {
  const a = audio();
  if (!a) return;
  const asked = performance.now();
  void recording(a, name).then((buffer) => {
    // If it took too long to arrive, the moment has gone.
    if (!buffer || !read() || document.hidden || a.ctx.state !== "running" || performance.now() - asked > (effect ? 250 : 1200)) return;
    const source = a.ctx.createBufferSource(), gain = a.ctx.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    gain.gain.value = volume;
    source.connect(gain).connect(a.out);
    if (!effect) {
      saying?.gain.setTargetAtTime(0, a.ctx.currentTime, 0.02);
      saying = gain;
    }
    source.start();
  });
}

function audio(): Audio | null {
  if (!read() || document.hidden || !window.AudioContext) return null;
  if (!shared) {
    const ctx = new AudioContext();
    const out = ctx.createGain();
    out.gain.value = 0.5;
    out.connect(ctx.destination);
    shared = { ctx, out, takes: new Map() };
    for (const name of [...MEOWS, "hiss", "purr", "snore", "box", "canopy", "flutter", "power", "dial", "wind", "city"]) void recording(shared, name);
  }
  // Browsers keep the context suspended until a click or a key press.
  if (shared.ctx.state === "suspended") void shared.ctx.resume();
  return shared;
}

function volume() {
  if (shared) shared.out.gain.setTargetAtTime(read() && !document.hidden ? 0.5 : 0, shared.ctx.currentTime, 0.015);
}

// Keep the recordings running across a change of wind. Only the volume follows the scroll.
class Ambience {
  private source?: AudioBufferSourceNode;
  private gain?: GainNode;
  private level = 0;
  constructor(private readonly name: string) {}

  mix(a: Audio, level: number) {
    if (level === this.level || (level > 0 && Math.abs(level - this.level) < 0.003)) return;
    this.level = level;
    if (this.gain) {
      if (this.source) this.gain.gain.setTargetAtTime(level, a.ctx.currentTime, 0.07);
      return;
    }
    if (!level) return;
    const gain = a.ctx.createGain();
    this.gain = gain;
    void recording(a, this.name).then((buffer) => {
      // It may have been muted or left the page while the recording was on its way.
      if (this.gain !== gain) return;
      if (!buffer || !this.level) {
        this.gain = undefined;
        return;
      }
      const source = a.ctx.createBufferSource();
      this.source = source;
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = 0.5;
      source.loopEnd = 14.5;
      gain.gain.value = 0;
      source.connect(gain).connect(a.out);
      source.start(0, 0.5);
      gain.gain.setTargetAtTime(this.level, a.ctx.currentTime, 0.3);
    });
  }

  stop() {
    if (this.source && this.gain) {
      const now = this.source.context.currentTime;
      this.gain.gain.setTargetAtTime(0, now, 0.05);
      this.source.stop(now + 0.3);
    }
    this.level = 0;
    this.source = this.gain = undefined;
  }
}

const wind = new Ambience("wind"), city = new Ambience("city");
function silenceOutside() {
  wind.stop();
  city.stop();
}

export const voice = {
  meow(): void {
    const now = performance.now();
    if (now - lastMeow < 420) return;
    lastMeow = now;
    // Never the same one twice in a row.
    take = (take + 1 + Math.floor(Math.random() * (MEOWS.length - 1))) % MEOWS.length;
    play(MEOWS[take], 0.8);
  },
  hiss: () => play("hiss", 0.9),
  snore: () => play("snore", 0.75, 0.86 + Math.random() * 0.06),
  hello() {
    take = 2;
    play(MEOWS[take], 0.55, 1.05);
  },
  thump: () => play("box", 0.88, 0.96, true),
  open: () => play("canopy", 0.8, 0.9, true),
  flutter: () => play("flutter", 0.32, 0.92, true),
  power: () => play("power", 0.75, 1, true),
  dial: () => play("dial", 0.62, 1, true),
  outside(breeze: number, traffic: number) {
    if (!shared || !read() || shared.ctx.state !== "running") return;
    wind.mix(shared, breeze);
    city.mix(shared, traffic);
  },
  silenceOutside,
  /** Goes on for a moment, and longer if it is asked again before that is over. */
  purr(): void {
    const a = audio();
    if (!a) return;
    const until = a.ctx.currentTime + 1.5, before = hushed;
    const fade = (p: NonNullable<typeof purring>) => {
      const { gain } = p.gain, now = a.ctx.currentTime;
      p.end = until;
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(0.9, now, 0.12);
      gain.setTargetAtTime(0, until, 0.3);
      p.source.stop(until + 1.8);
    };
    if (purring && purring.end + 1 > a.ctx.currentTime) return fade(purring);
    void recording(a, "purr").then((buffer) => {
      if (!buffer || !read() || hushed !== before || (purring && purring.end + 1 > a.ctx.currentTime)) return;
      const source = a.ctx.createBufferSource(), gain = a.ctx.createGain();
      source.buffer = buffer;
      source.loop = true;
      // The ends of an mp3 have a little silence in them.
      source.loopStart = 0.06;
      source.loopEnd = buffer.duration - 0.12;
      gain.gain.value = 0;
      source.connect(gain).connect(a.out);
      source.start();
      fade((purring = { gain, source, end: until }));
    });
  },
  /** Stops purring. */
  quiet(): void {
    hushed++;
    if (!purring || !shared) return;
    const { gain, source } = purring, now = shared.ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0, now, 0.12);
    source.stop(now + 0.8);
    purring = null;
  },
};
