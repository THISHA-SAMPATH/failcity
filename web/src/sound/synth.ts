import type { Sound } from "./cues";

/** City Rescue has one sound more than the match. */
export type Heard = Sound | "siren";

/** One note: its pitch, and where it glides to. Times are in seconds. */
type Note = readonly [from: number, to: number, at: number, length: number];

// Calm and short. Bad news falls, good news rises.
const notes: Record<Heard, readonly Note[]> = {
  start: [[262, 262, 0, 0.3], [392, 392, 0.15, 0.5]],
  "power-out": [[160, 30, 0, 0.7]],
  "power-back": [[110, 220, 0, 0.6], [330, 330, 0.4, 0.5]],
  down: [[247, 165, 0, 0.45]],
  slow: [[220, 208, 0, 0.35]],
  back: [[294, 294, 0, 0.18], [392, 392, 0.13, 0.35]],
  murmur: [[196, 208, 0, 0.12], [220, 196, 0.14, 0.12], [185, 196, 0.28, 0.16]],
  strike: [[98, 55, 0, 0.35]],
  fixed: [[392, 392, 0, 0.15], [494, 494, 0.11, 0.15], [587, 587, 0.22, 0.4]],
  wrong: [[165, 156, 0, 0.14], [147, 139, 0.18, 0.25]],
  look: [[440, 494, 0, 0.12]],
  call: [[659, 659, 0, 0.09], [784, 784, 0.1, 0.16]],
  "last-minute": [[523, 523, 0, 0.3], [523, 523, 0.5, 0.5]],
  won: [[262, 262, 0, 0.3], [330, 330, 0.2, 0.3], [392, 392, 0.4, 0.3], [523, 523, 0.6, 0.9]],
  siren: [[440, 660, 0, 0.3], [660, 440, 0.3, 0.3], [440, 660, 0.6, 0.3], [660, 440, 0.9, 0.35]],
  lost: [[330, 330, 0, 0.35], [262, 262, 0.3, 0.35], [196, 185, 0.6, 1]],
};

// Together they make one soft chord. Each district that fails leaves a gap.
const voices: Record<string, number> = { power: 98, water: 147, exchange: 196, hospital: 247, metro: 294 };

const humLevel = 0.035;
const noteLevel = 0.12;

/** Makes every sound from plain waves, so there is no file to load. */
export class Synth {
  #ctx: AudioContext;
  #hum: GainNode;
  #voices = new Map<string, GainNode>();
  #free = 0;

  constructor(ctx: AudioContext) {
    this.#ctx = ctx;
    this.#hum = ctx.createGain();
    this.#hum.gain.value = humLevel;
    const soft = ctx.createBiquadFilter();
    soft.type = "lowpass";
    soft.frequency.value = 700;
    this.#hum.connect(soft).connect(ctx.destination);
    for (const [id, pitch] of Object.entries(voices)) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.#hum);
      // Two waves slightly apart drift against each other like machines do.
      for (const detune of [-4, 4]) {
        const wave = ctx.createOscillator();
        wave.type = "triangle";
        wave.frequency.value = pitch;
        wave.detune.value = detune;
        wave.connect(gain);
        wave.start();
      }
      this.#voices.set(id, gain);
    }
  }

  hum(levels: Record<string, number>) {
    const all = [...this.#voices.keys()].map((id) => levels[id] ?? 0);
    // Without power everything stops at once. The rest fades.
    const pace = all.every((l) => l === 0) ? 0.03 : 0.5;
    for (const [id, gain] of this.#voices) {
      gain.gain.setTargetAtTime(levels[id] ?? 0, this.#ctx.currentTime, pace);
    }
  }

  play(sound: Heard) {
    // Two events in one moment are heard one after the other.
    const start = Math.max(this.#ctx.currentTime, this.#free);
    this.#free = start + 0.18;
    for (const [from, to, at, length] of notes[sound]) {
      const wave = this.#ctx.createOscillator();
      const gain = this.#ctx.createGain();
      const begin = start + at;
      wave.type = "triangle";
      wave.frequency.setValueAtTime(from, begin);
      wave.frequency.exponentialRampToValueAtTime(to, begin + length);
      gain.gain.setValueAtTime(0, begin);
      gain.gain.linearRampToValueAtTime(noteLevel, begin + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, begin + length);
      wave.connect(gain).connect(this.#ctx.destination);
      wave.start(begin);
      wave.stop(begin + length + 0.05);
    }
  }
}
