// Every noise the cat makes. They are recordings of real cats (art/sounds.sh, and the credits page), and nobody downloads them
// until sound is turned on. The choice is remembered on this device.

import { useSyncExternalStore } from "react";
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
  if (value) return voice.meow();
  voice.quiet();
  if (shared) saying?.gain.setTargetAtTime(0, shared.ctx.currentTime, 0.02);
}

export function useSound(): [boolean, (value: boolean) => void] {
  return [useSyncExternalStore(subscribe, read, () => false), setSound];
}

interface Audio {
  ctx: AudioContext;
  out: GainNode;
  noise: AudioBuffer;
  takes: Map<string, Promise<AudioBuffer | null>>;
}

let shared: Audio | null = null;
let purring: { gain: GainNode; source: AudioBufferSourceNode; end: number } | null = null;
let saying: GainNode | null = null;
let lastMeow = 0;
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
function play(name: string, volume: number, rate = 0.96 + Math.random() * 0.09): void {
  const a = audio();
  if (!a) return;
  const asked = a.ctx.currentTime;
  void recording(a, name).then((buffer) => {
    // If it took too long to arrive, the moment has gone.
    if (!buffer || !read() || a.ctx.currentTime - asked > 1.2) return;
    const source = a.ctx.createBufferSource(), gain = a.ctx.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    gain.gain.value = volume;
    source.connect(gain).connect(a.out);
    saying?.gain.setTargetAtTime(0, a.ctx.currentTime, 0.02);
    saying = gain;
    source.start();
  });
}

function audio(): Audio | null {
  if (!read()) return null;
  if (!shared) {
    const ctx = new AudioContext();
    const out = ctx.createGain();
    out.gain.value = 0.5;
    out.connect(ctx.destination);
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    shared = { ctx, out, noise, takes: new Map() };
    for (const name of [...MEOWS, "hiss", "purr", "snore"]) void recording(shared, name);
  }
  // Browsers keep the context suspended until a click or a key press.
  if (shared.ctx.state === "suspended") void shared.ctx.resume();
  return shared;
}

function burst(length: number, from: number, to: number, volume: number, q = 0.8): void {
  const a = audio();
  if (!a) return;
  const t = a.ctx.currentTime;
  const source = a.ctx.createBufferSource();
  source.buffer = a.noise;
  source.loop = true;
  const band = a.ctx.createBiquadFilter();
  band.type = "bandpass";
  band.Q.value = q;
  band.frequency.setValueAtTime(from, t);
  band.frequency.exponentialRampToValueAtTime(to, t + length);
  const gain = a.ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + Math.min(0.04, length / 3));
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  source.connect(band).connect(gain).connect(a.out);
  source.start(t);
  source.stop(t + length + 0.05);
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
  thump: () => burst(0.12, 260, 90, 1.4, 1),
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
