/** Ranks, small missions and colours. All of it lives on this phone, and none of it makes a player stronger. */
import type { OwnWeapon } from './weapons/rig';

/** What it takes to get from each rank to the next. The first one comes after a single round. */
export const STEPS = [100, 300, 450, 650, 850, 1100, 1400, 1700, 2100, 2500, 3000];
export const RANKS = STEPS.length + 1;
/** The metal of each badge, light and dark. */
export const METALS: [string, string][] = [['#a9b4b8', '#66747a'], ['#8d8f92', '#4a4e52'], ['#d98a5c', '#8a4a2a'], ['#c99a4e', '#7a5520'], ['#9fc0cf', '#4f7081'], ['#e8eef0', '#96a3a8'],
  ['#ffd35c', '#b07a12'], ['#c9e6de', '#6fa396'], ['#9fe8ff', '#3c93bd'], ['#8d7bc4', '#3b2d6b'], ['#ff9a62', '#b9430f'], ['#fff3d0', '#f0642d']];

/** The light of the weapon and of its shots. Orange is left to the enemy. */
export const BEAMS = [0x59dcff, 0x4dff9a, 0xa67bff, 0xff6fc4, 0xffe066, 0xffffff];
/** The same light inside the weapon, deeper. */
export const GLOWS = [0x0fb2f5, 0x10d860, 0x7030ff, 0xff2a9d, 0xffb800, 0xc8d4dc];
export interface Paint { gun: number; ceramic: number; steel: number }
/** The body of the weapon. */
export const PAINTS: Paint[] = [
  { gun: 0x6b747b, ceramic: 0x838c91, steel: 0xb4bdc3 },
  { gun: 0xb79a68, ceramic: 0xd9c49a, steel: 0x8f8169 },
  { gun: 0x4f7a55, ceramic: 0x2f4a36, steel: 0xa9b8a5 },
  { gun: 0x2f5fb0, ceramic: 0x1b2f5c, steel: 0xb4c6e6 },
  { gun: 0xa8202c, ceramic: 0x3a1216, steel: 0xc9b2b2 },
  { gun: 0xe9e6dc, ceramic: 0xf6f3ea, steel: 0x33393d },
  { gun: 0xe6a92e, ceramic: 0x2b2a2c, steel: 0xffd879 },
];
export type Part = 'beam' | 'paint';
/** What each rank opens, from the second on. */
export const GIFTS: { part: Part; at: number }[] = [
  { part: 'beam', at: 1 }, { part: 'paint', at: 1 }, { part: 'beam', at: 2 }, { part: 'paint', at: 2 }, { part: 'beam', at: 3 }, { part: 'paint', at: 3 },
  { part: 'beam', at: 4 }, { part: 'paint', at: 4 }, { part: 'beam', at: 5 }, { part: 'paint', at: 5 }, { part: 'paint', at: 6 },
];
/** The rank that opens a colour. */
export const opens = (part: Part, at: number) => (at ? GIFTS.findIndex((g) => g.part === part && g.at === at) + 2 : 1);

/** What happened to this player in one finished round. */
export interface Feats {
  won: boolean; elims: number; hits: number; points: number;
  hunt: boolean; friends: boolean; stars: number; weapon: OwnWeapon | null;
  gold: number; powers: number; dark: number; rush: number; row: number;
  /** Seconds with the crown, and evenings played to the end. */
  crown: number; party: number;
}
export const FEATS: Feats = { won: false, elims: 0, hits: 0, points: 0, hunt: false, friends: false, stars: 0, weapon: null, gold: 0, powers: 0, dark: 0, rush: 0, row: 0, crown: 0, party: 0 };

interface Mission { goal: number; xp: number; count: (f: Feats) => number; /** The best of one round counts, not the sum. */ best?: true }
export const MISSIONS = {
  hits: { goal: 20, xp: 80, count: (f) => f.hits },
  outs: { goal: 8, xp: 100, count: (f) => f.elims },
  rounds: { goal: 3, xp: 60, count: () => 1 },
  wins: { goal: 2, xp: 120, count: (f) => Number(f.won) },
  gold: { goal: 1, xp: 80, count: (f) => f.gold },
  powers: { goal: 5, xp: 80, count: (f) => f.powers },
  dark: { goal: 2, xp: 100, count: (f) => f.dark },
  rush: { goal: 2, xp: 100, count: (f) => f.rush },
  row: { goal: 4, xp: 100, count: (f) => f.row, best: true },
  pulse: { goal: 5, xp: 90, count: (f) => (f.weapon === 'pulse' ? f.elims : 0) },
  plasma: { goal: 5, xp: 90, count: (f) => (f.weapon === 'plasma' ? f.elims : 0) },
  rail: { goal: 5, xp: 90, count: (f) => (f.weapon === 'rail' ? f.elims : 0) },
  hunt: { goal: 1, xp: 80, count: (f) => Number(f.hunt) },
  daily: { goal: 1, xp: 80, count: (f) => Number(f.stars > 0) },
  friend: { goal: 1, xp: 120, count: (f) => Number(f.friends) },
  crown: { goal: 30, xp: 100, count: (f) => f.crown },
  party: { goal: 1, xp: 150, count: (f) => f.party },
} satisfies Record<string, Mission> as Record<MissionId, Mission>;
export type MissionId = 'hits' | 'outs' | 'rounds' | 'wins' | 'gold' | 'powers' | 'dark' | 'rush' | 'row' | 'pulse' | 'plasma' | 'rail' | 'hunt' | 'daily' | 'friend' | 'crown' | 'party';
const ARMS: MissionId[] = ['pulse', 'plasma', 'rail'];
const IDS = Object.keys(MISSIONS) as MissionId[];
export const SLOTS = 3;

export interface Open { id: MissionId; have: number }
export interface Progress { xp: number; open: Open[]; beam: number; paint: number; /** The last round that was counted. */ last: string }
export interface Gain {
  /** For the round itself, and with the missions. */
  round: number; total: number; from: number; to: number; done: MissionId[];
}

/** Rank from 1, and the way to the next. */
export function rankOf(xp: number) {
  let left = xp;
  for (let i = 0; i < STEPS.length; i++) {
    if (left < STEPS[i]) return { rank: i + 1, have: left, need: STEPS[i], part: left / STEPS[i] };
    left -= STEPS[i];
  }
  return { rank: RANKS, have: 0, need: 0, part: 1 };
}

/** A mission that is not open already, nor the one that just went. */
export function draw(open: Open[], gone: MissionId[] = [], random = Math.random): Open {
  const armed = open.some((o) => ARMS.includes(o.id));
  const free = IDS.filter((id) => !gone.includes(id) && !open.some((o) => o.id === id) && !(armed && ARMS.includes(id)));
  return { id: free[Math.floor(random() * free.length)], have: 0 };
}

/** The round is over. Losing pays as well: only the last part is for winning. */
export function after(p: Progress, f: Feats, random = Math.random): { next: Progress; gain: Gain } {
  const round = 50 + Math.min(150, Math.round(f.points / 5)) + (f.won ? 50 : 0);
  const done: MissionId[] = [];
  let open = p.open.map((o) => {
    const m = MISSIONS[o.id];
    const have = Math.min(m.goal, m.best ? Math.max(o.have, m.count(f)) : o.have + m.count(f));
    if (have >= m.goal) done.push(o.id);
    return { id: o.id, have };
  });
  const total = round + done.reduce((sum, id) => sum + MISSIONS[id].xp, 0);
  // A new one takes the place of each that is done.
  for (const id of done) {
    const i = open.findIndex((o) => o.id === id);
    const fresh = draw(open, done, random);
    open = open.map((o, k) => (k === i ? fresh : o));
  }
  return { next: { ...p, xp: p.xp + total, open }, gain: { round, total, from: p.xp, to: p.xp + total, done } };
}

/** Whatever was stored, made whole. */
export function mend(was: unknown, random = Math.random): Progress {
  const w = (was && typeof was === 'object' ? was : {}) as Partial<Record<keyof Progress, unknown>>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const xp = Math.min(1e7, num(w.xp));
  const open: Open[] = [];
  for (const o of Array.isArray(w.open) ? w.open : []) if (IDS.includes(o?.id) && open.length < SLOTS && !open.some((q) => q.id === o.id)) open.push({ id: o.id, have: Math.min(MISSIONS[o.id as MissionId].goal - 1, num(o.have)) });
  while (open.length < SLOTS) open.push(draw(open, [], random));
  const { rank } = rankOf(xp);
  const own = (part: Part, n: number, all: number) => (n < all && opens(part, n) <= rank ? n : 0);
  return { xp, open, beam: own('beam', num(w.beam), BEAMS.length), paint: own('paint', num(w.paint), PAINTS.length), last: typeof w.last === 'string' ? w.last.slice(0, 80) : '' };
}

const STORE = 'house-titans-rank';
let mine: Progress | null = null;
export function progress(): Progress {
  if (!mine) {
    let was: unknown = null;
    try {
      was = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    } catch { /* storage unavailable */ }
    save(mend(was));
  }
  return mine!;
}
function save(p: Progress) {
  mine = p;
  try {
    localStorage.setItem(STORE, JSON.stringify(p));
  } catch { /* storage unavailable */ }
}
// Another tab may have played on.
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => e.key === STORE && (mine = null));

/** `round` names the round, so that a page loaded again does not count it twice. */
export function finish(round: string, f: Partial<Feats>): Gain | null {
  if (progress().last === round) return null;
  const { next, gain } = after(progress(), { ...FEATS, ...f });
  save({ ...next, last: round });
  return gain;
}
/** Another mission instead of this one. Free, but it starts from nothing. */
export function swap(id: MissionId) {
  const p = progress();
  save({ ...p, open: p.open.map((o) => (o.id === id ? draw(p.open, [id]) : o)) });
}
export function wear(part: Part, at: number) {
  const p = progress();
  if (opens(part, at) <= rankOf(p.xp).rank) save({ ...p, [part]: at });
}

/** What the others in the room are told: the rank and the two colours, as one number. */
export const look = () => {
  const p = progress();
  return rankOf(p.xp).rank * 100 + p.beam * 10 + p.paint;
};
export const readLook = (n: number | null | undefined) => (n ? { rank: Math.min(RANKS, Math.max(1, Math.floor(n / 100))), beam: BEAMS[Math.floor(n / 10) % 10] ?? BEAMS[0] } : null);
