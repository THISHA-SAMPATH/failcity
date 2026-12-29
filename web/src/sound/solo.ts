import { mutedKey } from "./soundscape";
import { Synth, type Heard } from "./synth";

/** The sounds of a game without a match. It keeps to the same sound button. */
export class Solo {
  #storage: Storage;
  #ctx: AudioContext | undefined;
  #synth: Synth | undefined;

  constructor(storage: Storage) {
    this.#storage = storage;
  }

  muted = () => this.#storage.getItem(mutedKey) === "1";

  mute(muted: boolean) {
    this.#storage.setItem(mutedKey, muted ? "1" : "0");
    void (muted ? this.#ctx?.suspend() : this.#ctx?.resume());
  }

  play = (sound: Heard) => {
    if (this.muted() || document.hidden) return;
    if (!this.#ctx) {
      try {
        this.#ctx = new AudioContext();
      } catch {
        return; // This browser has no sound. All of it is on the screen too.
      }
      this.#synth = new Synth(this.#ctx);
    }
    this.#synth?.play(sound);
  };

  close() {
    void this.#ctx?.close();
    this.#ctx = this.#synth = undefined;
  }
}
