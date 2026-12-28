// Follows people from one look of the camera to the next, so one blurred or dark picture does not decide a shot.
// Boxes and shirt colours only, in memory; no picture is kept here.
import { type Box, under } from './geometry';
import { type Tone, apart } from './shirt';

/** What one look says about one person. `tone` is the colour of the chest, when it is one solid colour. */
export interface Look { id: string | null; other: boolean; tone: Tone | null; /** Whose shirt it resembles in light learned on the way: keeps a name, never gives one. */ like?: string | null }
export interface Track { box: Box; at: number; since: number; id: string | null; other: boolean; /** Looks in a row that spoke against the name. */ against: number; sure: number; /** When the shirt was last recognised. */ proof: number }
export interface Hold { box: Box; who: 'player' | 'other' | 'unclear'; id: string | null }

/** Someone new must be a clear person; someone already followed may be blurred for a moment. */
const NEW_SCORE = 0.45;
const LOST_MS = 450;
/** How far back a shot reaches: the tap itself moves the phone. */
export const GRACE_MS = 240;
/** Looks in a row in another colour, until the name is taken back. */
const AGAINST = 2;
/** How long a name is believed without seeing the shirt again. */
const PROOF_MS = 380;
/** How far beside the body a moved crosshair may be, as a part of the box. */
const NEAR = 0.04;
/** Colours of one shirt in other light: how many, and how far from the scanned one. */
const LIGHTS = 4;
const FAR = 22;

const overlap = (a: Box, b: Box) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / (a.w * a.h + b.w * b.h - w * h) : 0;
};
/** How well a box continues a track: 0 is not at all. */
const fits = (t: Box, b: Box) => {
  const size = Math.max(t.h / b.h, b.h / t.h, Math.sqrt((t.w * t.h) / (b.w * b.h)), Math.sqrt((b.w * b.h) / (t.w * t.h)));
  if (size > 1.7) return 0;
  const far = Math.hypot(t.x + t.w / 2 - b.x - b.w / 2, (t.y + t.h / 2 - b.y - b.h / 2) * 0.6) / Math.max(t.w, b.w);
  return Math.max(0, overlap(t, b) + Math.max(0, 0.9 - far) * 0.5 - (size - 1) * 0.3);
};

export class Tracker {
  private tracks: Track[] = [];
  private past: { at: number; tracks: Track[] }[] = [];
  /** Other light, learned while somebody is followed. */
  private readonly learned = new Map<string, { of: Tone; also: Tone[] }>();

  reset() {
    this.tracks = [];
    this.past = [];
    this.learned.clear();
  }

  /** The scanned colour of a player, and how it looked in other rooms. */
  tones(id: string, shirt: Tone): Tone[] {
    const known = this.learned.get(id);
    if (!known || known.of.some((v, i) => v !== shirt[i])) {
      this.learned.set(id, { of: shirt, also: [] });
      return [shirt];
    }
    return [shirt, ...known.also];
  }

  update(people: Box[], read: (b: Box) => Look, now: number) {
    const left = [...people];
    const pairs = this.tracks.flatMap((t) => left.map((b) => ({ t, b, k: fits(t.box, b) }))).filter((p) => p.k > 0.12).sort((a, b) => b.k - a.k);
    const met = new Set<Track>();
    for (const { t, b, k } of pairs) {
      if (met.has(t) || !left.includes(b)) continue;
      met.add(t);
      left.splice(left.indexOf(b), 1);
      // Somebody else could be the one who moved here, or it moved too far to be certain: then only the shirt itself tells.
      const rivalry = pairs.some((p) => (p.t === t) !== (p.b === b) && p.k > k * 0.4);
      this.see(t, b, read(b), now, rivalry || overlap(t.box, b) < 0.35);
    }
    for (const b of left) {
      if (b.score < NEW_SCORE) continue;
      const t: Track = { box: b, at: now, since: now, id: null, other: false, against: 0, sure: 0, proof: -1e9 };
      this.see(t, b, read(b), now);
      this.tracks.push(t);
    }
    // Two people who cross may change places: both have to show their colour again.
    const seen = this.tracks.filter((t) => t.at === now);
    for (const t of seen) for (const o of seen) if (t !== o && overlap(t.box, o.box) > 0.35) t.sure = 0;
    this.tracks = this.tracks.filter((t) => now - t.at < LOST_MS);
    this.past = [{ at: now, tracks: this.tracks.filter((t) => t.at === now).map((t) => ({ ...t })) }, ...this.past.filter((p) => now - p.at < GRACE_MS * 2)].slice(0, 12);
  }

  private see(t: Track, box: Box, look: Look, now: number, doubt = false) {
    const still = overlap(t.box, box) > 0.5;
    t.box = box;
    t.at = now;
    if (doubt && !look.id) [t.id, t.sure] = [null, 0];
    // Proof in learned light, for somebody who has the name already.
    if (t.id && !look.id && !look.other && look.like === t.id && still) {
      [t.proof, t.against] = [now, 0];
      return;
    }
    if (look.id) {
      // Another scanned shirt is seen clearly: that counts at once, as a first look would.
      if (t.id !== look.id) t.sure = 0;
      [t.id, t.other, t.against] = [look.id, false, 0];
      t.sure = Math.min(5, t.sure + 1);
      t.proof = now;
    } else if (look.other) {
      if (t.id && t.sure > 1 && ++t.against < AGAINST) return;
      [t.id, t.other, t.sure] = [null, true, 0];
    } else if (t.id && t.sure <= 0) t.id = null;
    else if (t.id && look.tone && t.sure >= 3) this.adapt(t.id, look.tone);
  }

  /** The same person, followed without a break, in light the scan did not know. */
  private adapt(id: string, tone: Tone) {
    const known = this.learned.get(id);
    if (!known || apart(tone, known.of) > FAR) return;
    for (const [other, k] of this.learned) if (other !== id && [k.of, ...k.also].some((o) => apart(tone, o) < FAR)) return;
    if ([known.of, ...known.also].some((o) => apart(tone, o) < 6)) return;
    known.also = [tone, ...known.also].slice(0, LIGHTS);
  }

  /**
   * Who is under the crosshair in the newest look. With `grace`, also who was there a moment ago: the tap moves the phone,
   * and a moving picture may show nobody. That needs the player to be still near the crosshair, or lost from sight.
   */
  aim(x: number, y: number, now: number, grace = 0): Hold | null {
    const named = (t: Track) => (t.against || t.at - t.proof > PROOF_MS ? null : t.id);
    const at = (p: { tracks: Track[] }): Hold | null => {
      const there = p.tracks.filter((t) => under([t.box], x, y).length);
      if (!there.length) return null;
      const { box } = there.reduce((m, t) => (t.box.score > m.box.score ? t : m));
      const id = there.every((t) => named(t) === named(there[0])) ? named(there[0]) : null;
      return { box, id, who: id ? 'player' : there.every((t) => t.other || t.against) ? 'other' : 'unclear' };
    };
    const [last, ...before] = this.past;
    const here = last ? at(last) : null;
    if (!grace || here?.id || here?.who === 'other' || !last) return here;
    for (const p of before) {
      if (now - p.at > grace) break;
      const was = at(p);
      if (was?.who === 'other') return here;
      // Crossed with somebody just then.
      if (p.tracks.filter((t) => t.sure < 1 && overlap(t.box, (here ?? was ?? t).box) > 0.35).length > 1) return here;
      if (!was?.id) continue;
      const seen = last.tracks.filter((t) => t.id === was.id).map((t) => t.box);
      // Whoever stands there now must be the same person.
      if (here && overlap(here.box, was.box) < 0.35) return here;
      if (!here && seen.length && !seen.some((b) => x > b.x - b.w * NEAR && x < b.x + b.w * (1 + NEAR) && y > b.y - b.h * NEAR && y < b.y + b.h)) return null;
      if (!here && !seen.length && last.tracks.some((t) => !t.id)) return null;
      return was;
    }
    return here;
  }

  find(id: string) {
    return this.past[0]?.tracks.filter((t) => t.id === id).map((t) => t.box) ?? [];
  }
}
