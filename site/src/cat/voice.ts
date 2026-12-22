// Every noise the cat makes, synthesised on the spot. Silent until the visitor turns sound on;
// the choice is remembered on this device.

import { useSyncExternalStore } from "react";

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
  if (value) voice.meow();
  else voice.purr(false);
}

export function useSound(): [boolean, (value: boolean) => void] {
  return [useSyncExternalStore(subscribe, read, () => false), setSound];
}

interface Audio {
  ctx: AudioContext;
  out: GainNode;
  noise: AudioBuffer;
}

let shared: Audio | null = null;
let purring: { gain: GainNode; stop: () => void } | null = null;
let lastMeow = 0;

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
    shared = { ctx, out, noise };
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
  /** A sawtooth through two moving resonances, which is roughly how a mouth does it. */
  meow(pitch = 1): void {
    const a = audio();
    if (!a || a.ctx.currentTime - lastMeow < 0.16) return;
    const t = a.ctx.currentTime;
    lastMeow = t;
    const length = 0.42 + Math.random() * 0.16;
    const f = 520 * pitch * (0.92 + Math.random() * 0.2);
    const osc = a.ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(f * 0.86, t);
    osc.frequency.linearRampToValueAtTime(f * 1.3, t + length * 0.35);
    osc.frequency.linearRampToValueAtTime(f * 0.78, t + length);
    const gain = a.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.42, t + 0.06);
    gain.gain.setValueAtTime(0.42, t + length * 0.55);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    for (const [start, peak, end, q] of [
      [420, 1050, 480, 5],
      [1700, 2300, 950, 8],
    ]) {
      const formant = a.ctx.createBiquadFilter();
      formant.type = "bandpass";
      formant.Q.value = q;
      formant.frequency.setValueAtTime(start, t);
      formant.frequency.linearRampToValueAtTime(peak, t + length * 0.4);
      formant.frequency.linearRampToValueAtTime(end, t + length);
      osc.connect(formant).connect(gain);
    }
    gain.connect(a.out);
    osc.start(t);
    osc.stop(t + length + 0.05);
  },
  hiss: () => burst(0.75, 5200, 3400, 0.7),
  crunch: () => burst(0.07, 1900, 700, 0.8, 2.5),
  spray: () => burst(0.2, 7600, 6200, 0.6),
  slap: () => burst(0.12, 260, 90, 1.4, 1),
  pluck(index: number): void {
    const a = audio();
    if (!a) return;
    const t = a.ctx.currentTime;
    const scale = [0, 3, 5, 7, 10, 12, 15, 17];
    const osc = a.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = 196 * Math.pow(2, scale[index % scale.length] / 12);
    const gain = a.ctx.createGain();
    gain.gain.setValueAtTime(0.4, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    osc.connect(gain).connect(a.out);
    osc.start(t);
    osc.stop(t + 0.75);
  },
  /** Low noise, fluttering 25 times a second. */
  purr(active: boolean): void {
    if (!active) {
      if (purring && shared) {
        const { gain, stop } = purring;
        gain.gain.setTargetAtTime(0, shared.ctx.currentTime, 0.18);
        window.setTimeout(stop, 900);
        purring = null;
      }
      return;
    }
    if (purring) return;
    const a = audio();
    if (!a) return;
    const source = a.ctx.createBufferSource();
    source.buffer = a.noise;
    source.loop = true;
    const low = a.ctx.createBiquadFilter();
    low.type = "lowpass";
    low.frequency.value = 210;
    low.Q.value = 4;
    const flutter = a.ctx.createGain();
    flutter.gain.value = 0.55;
    const rate = a.ctx.createOscillator();
    rate.type = "sawtooth";
    rate.frequency.value = 25;
    const depth = a.ctx.createGain();
    depth.gain.value = 0.5;
    rate.connect(depth).connect(flutter.gain);
    const gain = a.ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(1.1, a.ctx.currentTime, 0.2);
    source.connect(low).connect(flutter).connect(gain).connect(a.out);
    source.start();
    rate.start();
    purring = {
      gain,
      stop: () => {
        source.stop();
        rate.stop();
        gain.disconnect();
      },
    };
  },
};
