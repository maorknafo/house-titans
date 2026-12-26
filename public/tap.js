// Hands the game's own sound to the clip recorder. The microphone is never opened.
const BLOCK = 2048;
registerProcessor('tap', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = true;
    this.port.onmessage = () => (this.on = false);
    this.fresh();
  }
  fresh() {
    this.l = new Float32Array(BLOCK);
    this.r = new Float32Array(BLOCK);
    this.n = 0;
  }
  process([input]) {
    if (!this.n) this.at = currentTime;
    if (input.length) {
      this.l.set(input[0], this.n);
      this.r.set(input[1] ?? input[0], this.n);
    }
    this.n += 128;
    if (this.n === BLOCK) {
      this.port.postMessage({ at: this.at, l: this.l, r: this.r }, [this.l.buffer, this.r.buffer]);
      this.fresh();
    }
    return this.on;
  }
});
