/** Shows how smooth the drawing is, for a page opened with ?fps. */
export class Meter {
  #text = document.createElement("output");
  #times: number[] = [];

  constructor() {
    this.#text.className = "fps";
    document.body.append(this.#text);
  }

  count(now: number) {
    this.#times.push(now);
    const first = this.#times[0] ?? now;
    if (now - first < 1000) return;
    const gaps = this.#times.slice(1).map((t, i) => t - (this.#times[i] ?? t));
    this.#text.textContent = `${String(Math.round((gaps.length * 1000) / (now - first)))} fps, slowest ${String(Math.round(Math.max(...gaps)))} ms`;
    this.#times = [now];
  }

  close() {
    this.#text.remove();
  }
}
