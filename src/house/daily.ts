import type { Player } from '../net';
import { type OwnWeapon, WEAPONS } from '../weapons/rig';
import { HOUSES } from './layout';

/** The same house, weapon and places for everybody on the same date. Nothing is asked of a server: the date says it all. */
export interface Daily { day: string; no: number; weapon: OwnWeapon; seed: number }
export interface Result { points: number; tries: number }
/** What a friend's link asks to beat. */
export interface Target { points: number; name: string }

export const DAILY_BOTS = 4;
export const DAILY_MS = 120000;
export const STARS = [300, 700, 1200];
const STORE = 'house-titans-daily';

/** The date on this phone, as 20261227. */
export const today = (d = new Date()) => String(d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate());
export const dateText = (day: string) => `${Number(day.slice(6))}.${Number(day.slice(4, 6))}`;

export function daily(day = today()): Daily {
  // Neighbouring dates must not look alike.
  let h = Number(day);
  for (let i = 0; i < 3; i++) h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ (h >>> 7);
  // Another weapon every day, in turn.
  const turn = Math.round(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6))) / 864e5);
  const seed = (h >>> 0) % 2147483646 + 1;
  return { day, seed, no: 1 + (seed % HOUSES), weapon: WEAPONS[turn % WEAPONS.length] };
}

/** 100 for everyone taken out, and half of all damage, so that every weapon earns alike. */
export const points = (p: Pick<Player, 'elims' | 'hits' | 'damage'>) => p.elims * 100 + Math.round((p.hits * p.damage) / 2);
export const stars = (n: number) => STARS.filter((s) => n >= s).length;

export function best(day = today()): Result | null {
  try {
    const was = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    return was?.day === day && was.points >= 0 && was.tries > 0 ? { points: Number(was.points), tries: Number(was.tries) } : null;
  } catch {
    return null;
  }
}
/** Keeps the better one. True if this is it. */
export function keep(day: string, n: number): boolean {
  const was = best(day);
  const better = n > (was?.points ?? 0);
  try {
    localStorage.setItem(STORE, JSON.stringify({ day, points: Math.max(n, was?.points ?? 0), tries: (was?.tries ?? 0) + 1 }));
  } catch { /* private mode */ }
  return better;
}

export const link = (day: string, n: number, name: string) => `${location.origin}${location.pathname}#d=${day}.${n}.${encodeURIComponent(name).replace(/\./g, '%2E')}`;
/** The invitation of a friend. An older one opens the house of today, without a mark to beat. */
export function invited(hash: string): { target: Target | null } | null {
  const m = /^#d=(\d{8})\.(\d{1,5})\.([^.]{0,200})$/.exec(hash);
  if (!m) return hash === '#d' ? { target: null } : null;
  let name = '';
  try {
    name = decodeURIComponent(m[3]).trim().slice(0, 14);
  } catch { /* a broken link still opens */ }
  return { target: m[1] === today() && Number(m[2]) > 0 ? { points: Number(m[2]), name } : null };
}
