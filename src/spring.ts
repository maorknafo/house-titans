/** Damped spring. Sub-stepped, so slow phone frames stay stable. */
export class Spring {
  v = 0;
  constructor(public stiffness: number, public damping: number, public x = 0) {}
  step(dt: number, target = 0) {
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((target - this.x) * this.stiffness - this.v * this.damping) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  push(v: number) {
    this.v += v;
  }
}

export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
export const smooth = (t: number) => t * t * (3 - 2 * t);
