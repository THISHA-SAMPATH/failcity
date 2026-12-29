import type { Game } from "../game/game";
import { named } from "../text";
import { cuesOf, humOf } from "./cues";
import { Synth } from "./synth";

export const mutedKey = "failcity.muted";
const captionFor = 3500; // ms

export interface Heard {
  muted: boolean;
  /** The last sounds in words, for whoever cannot hear them. */
  caption: string;
}

/** Turns what happens in the match into sound, and into captions. */
export class Soundscape {
  #game: Pick<Game, "get" | "subscribe">;
  #storage: Storage;
  #open: () => AudioContext;
  #heard: Heard;
  #listeners = new Set<() => void>();
  #ctx: AudioContext | undefined;
  #synth: Synth | undefined;
  #hum = "";
  #hide: ReturnType<typeof setTimeout> | undefined;

  constructor(game: Pick<Game, "get" | "subscribe">, storage: Storage, open = () => new AudioContext()) {
    this.#game = game;
    this.#storage = storage;
    this.#open = open;
    this.#heard = { muted: storage.getItem(mutedKey) === "1", caption: "" };
  }

  get = () => this.#heard;

  subscribe = (f: () => void) => {
    this.#listeners.add(f);
    return () => {
      this.#listeners.delete(f);
    };
  };

  /** Listens to the match until the returned function is called. */
  start = () => {
    let old = this.#game.get();
    const leave = this.#game.subscribe(() => {
      const now = this.#game.get();
      const cues = cuesOf(old, now);
      old = now;
      this.#tune();
      if (cues.length === 0) return;
      if (this.#audible()) cues.forEach((c) => this.#synth?.play(c.sound));
      this.#say(cues.map((c) => named(`caption.${c.sound}`).replace("{place}", c.district ? named(`district.${c.district}`) : "")).join(" "));
    });
    // A browser allows sound only after a tap or a key.
    window.addEventListener("pointerup", this.#wake);
    window.addEventListener("keydown", this.#wake);
    document.addEventListener("visibilitychange", this.#rest);
    return () => {
      leave();
      clearTimeout(this.#hide);
      window.removeEventListener("pointerup", this.#wake);
      window.removeEventListener("keydown", this.#wake);
      document.removeEventListener("visibilitychange", this.#rest);
      void this.#ctx?.close();
      this.#ctx = this.#synth = undefined;
    };
  };

  mute(muted: boolean) {
    this.#storage.setItem(mutedKey, muted ? "1" : "0");
    this.#set({ muted });
    if (!muted) this.#wake();
    this.#rest();
  }

  #set(change: Partial<Heard>) {
    this.#heard = { ...this.#heard, ...change };
    this.#listeners.forEach((f) => {
      f();
    });
  }

  #say(caption: string) {
    clearTimeout(this.#hide);
    this.#hide = setTimeout(() => {
      this.#set({ caption: "" });
    }, captionFor);
    this.#set({ caption });
  }

  #audible = () => !this.#heard.muted && !document.hidden && this.#ctx?.state === "running";

  #wake = () => {
    if (this.#heard.muted) return;
    if (!this.#ctx) {
      try {
        this.#ctx = this.#open();
      } catch {
        return; // This browser has no sound. The captions still tell.
      }
      this.#synth = new Synth(this.#ctx);
      this.#hum = "";
      this.#tune();
    }
    if (this.#ctx.state !== "running" && !document.hidden) void this.#ctx.resume();
  };

  #rest = () => {
    if (!this.#ctx) return;
    void (this.#heard.muted || document.hidden ? this.#ctx.suspend() : this.#ctx.resume());
  };

  #tune() {
    const levels = humOf(this.#game.get());
    const hum = JSON.stringify(levels);
    if (hum === this.#hum || !this.#synth) return;
    this.#hum = hum;
    this.#synth.hum(levels);
  }
}
