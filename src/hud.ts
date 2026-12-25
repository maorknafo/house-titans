import { t } from './i18n';
import type { Player, RoomState } from './net';

const $ = (id: string) => document.getElementById(id)!;
const LOW = 0.4;

/** Server times turned into this phone's clock, so the display runs smoothly between messages. */
export interface Clocks { start: number; end: number; meOut: number; meSafe: number; foeOut: number; foeSafe: number }

export function clocks(s: RoomState, me?: Player, foe?: Player): Clocks {
  const now = performance.now();
  const at = (ms?: number | null) => now + (ms ?? 0);
  return { start: at(s.startsIn), end: at(s.endsIn), meOut: at(me?.outIn), meSafe: at(me?.safeIn), foeOut: at(foe?.outIn), foeSafe: at(foe?.safeIn) };
}

/** Writes only what changed: this runs on every frame. */
const shown = new Map<string, string>();
function put(id: string, value: string, write: (e: HTMLElement) => void) {
  if (shown.get(id) === value) return;
  shown.set(id, value);
  write($(id));
}
const text = (id: string, value: string) => put(id, value, (e) => (e.textContent = value));
const cls = (id: string, name: string, on: boolean) => put(`${id}.${name}`, String(on), () => $(id).classList.toggle(name, on));

/** One block per hit that is left. */
function bar(id: string, health: number, full: number, damage: number) {
  const n = Math.ceil(full / damage);
  const left = Math.ceil(health / damage);
  put(id, `${left}/${n}`, (e) => {
    if (e.children.length !== n) e.replaceChildren(...Array.from({ length: n }, () => document.createElement('i')));
    [...e.children].forEach((c, i) => c.classList.toggle('off', i >= left));
  });
}

export function renderHud(s: RoomState, me?: Player, foe?: Player) {
  const { health, damage } = s.rules;
  text('mine', String(me?.elims ?? 0));
  text('theirs', String(foe?.elims ?? 0));
  text('myName', me?.name ?? '');
  text('foeName', foe?.name ?? '');
  bar('foeBar', foe?.health ?? 0, health, damage);
  bar('myBar', me?.health ?? 0, health, damage);
  text('myHealth', String(me?.health ?? 0));
  cls('game', 'low', !!me && me.health > 0 && me.health <= health * LOW);
}

/** Returns the whole seconds left in the round. */
export function tickHud(c: Clocks, s: RoomState, live: boolean): number {
  const now = performance.now();
  const left = Math.max(0, Math.ceil((c.end - Math.max(now, c.start)) / 1000));
  text('clock', `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
  cls('clock', 'last', live && left <= 10);
  const out = live && now < c.meOut;
  const safe = live && !out && now < c.meSafe;
  cls('game', 'out', out);
  cls('game', 'safe', safe);
  text('outLeft', out ? String(Math.ceil((c.meOut - now) / 1000)) : '');
  text('safeNote', safe ? t('safe', Math.ceil((c.meSafe - now) / 1000)) : '');
  if (out) {
    text('myHealth', '0');
    bar('myBar', 0, s.rules.health, s.rules.damage);
  } else if (live && $('myHealth').textContent === '0') {
    text('myHealth', String(s.rules.health));
    bar('myBar', s.rules.health, s.rules.health, s.rules.damage);
  }
  if (live && now >= c.foeOut && shown.get('foeBar')?.startsWith('0/')) bar('foeBar', s.rules.health, s.rules.health, s.rules.damage);
  return left;
}

export function renderResults(s: RoomState, me: Player, foe: Player, foeHere: boolean, iAmReady: boolean, foeReady: boolean) {
  const kind = s.winner === null ? 'draw' : s.winner === me.id ? 'win' : 'lose';
  $('results').className = kind;
  $('verdict').textContent = t(kind);
  $('final').replaceChildren(...[me, foe].map((p) => {
    const b = document.createElement('b');
    b.textContent = String(p.elims);
    return b;
  }));
  const acc = (p: Player) => (p.shots ? `${Math.round((p.hits / p.shots) * 100)}%` : '0%');
  const rows = [['', me.name, foe.name], [t('elims'), me.elims, foe.elims], [t('hits'), me.hits, foe.hits], [t('accuracy'), acc(me), acc(foe)]];
  $('stats').replaceChildren(...rows.map((cells, r) => {
    const tr = document.createElement('tr');
    cells.forEach((c, i) => {
      const cell = document.createElement(r && i ? 'td' : 'th');
      cell.textContent = String(c);
      tr.append(cell);
    });
    return tr;
  }));
  $('rematchNote').textContent = !foeHere ? t('foeGone', foe.name) : iAmReady ? t('waitFor', foe.name) : foeReady ? t('foeWants', foe.name) : '';
  $('rematch').textContent = !foeHere ? t('back') : iAmReady ? t('cancel') : t('rematch');
}
