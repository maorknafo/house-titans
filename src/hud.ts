import { type Key, t } from './i18n';
import type { Beacon, GameEvent, Player, RoomState } from './net';
import { rivalOf } from './rivals';

const $ = (id: string) => document.getElementById(id)!;
const LOW = 0.4;
/** Health bars show one block per ordinary hit, up to this many. */
const BLOCK = 20;
const MAX_BLOCKS = 20;

/** Server times turned into this phone's clock, so the display runs smoothly between messages. */
export interface Clocks { start: number; end: number; out: Record<string, number>; safe: Record<string, number>;
  beacons: (Beacon & { open: number; close: number })[];
  event: { kind: GameEvent['kind']; start: number; end: number } | null;
}

export function clocks(s: RoomState): Clocks {
  const now = performance.now();
  const each = (ms: (p: Player) => number) => Object.fromEntries(s.players.map((p) => [p.id, now + (ms(p) ?? 0)]));
  return { start: now + (s.startsIn ?? 0), end: now + (s.endsIn ?? 0), out: each((p) => p.outIn), safe: each((p) => p.safeIn),
    beacons: s.beacons.map((b) => ({ ...b, open: now + b.opensIn, close: now + b.closesIn })),
    event: s.event && { kind: s.event.kind, start: now + s.event.startsIn, end: now + s.event.endsIn } };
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

function bar(id: string, p?: Player, health = p?.health ?? 0) {
  const n = p ? Math.min(MAX_BLOCKS, Math.ceil(p.full / BLOCK)) : 0;
  const left = p ? Math.ceil((health / p.full) * n) : 0;
  put(id, `${left}/${n}`, (e) => {
    if (e.children.length !== n) e.replaceChildren(...Array.from({ length: n }, () => document.createElement('i')));
    [...e.children].forEach((c, i) => c.classList.toggle('off', i >= left));
  });
}

const vitals = (p?: Player, health = p?.health ?? 0) => {
  text('myHealth', String(health));
  bar('myBar', p, health);
  cls('game', 'low', !!p && health > 0 && health <= p.full * LOW);
};

export function renderHud(s: RoomState, me?: Player, foe?: Player) {
  const hunt = s.mode === 'hunt';
  cls('game', 'hunt', hunt);
  cls('game', 'titan', hunt && !!me && (me.role === 'titan' || me.role === 'minion') && s.phase === 'live');
  vitals(me);
  if (hunt) {
    const count = (role: string) => String(s.players.filter((p) => p.role === role).length);
    const titan = s.players.find((p) => p.role === 'titan');
    text('mine', count('hunter'));
    text('theirs', String(Number(count('minion')) + Number(!!titan)));
    text('myName', t('hunters'));
    text('foeName', t('titanSide'));
    text('titanName', titan ? t('titanIs', titan.name) : '');
    text('titanHealth', String(titan?.health ?? 0));
    bar('titanBar', titan);
    return bar('foeBar');
  }
  text('mine', String(me?.elims ?? 0));
  text('theirs', String(foe?.elims ?? 0));
  text('myName', me?.name ?? '');
  text('foeName', foe?.name ?? '');
  bar('foeBar', foe);
}

/** Returns the whole seconds left in the round. */
export function tickHud(c: Clocks, s: RoomState, live: boolean, me?: Player, foe?: Player): number {
  const now = performance.now();
  const left = Math.max(0, Math.ceil((c.end - Math.max(now, c.start)) / 1000));
  text('clock', `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
  cls('clock', 'last', live && left <= 10);
  const [outAt, safeAt] = me ? [c.out[me.id], c.safe[me.id]] : [0, 0];
  const out = live && now < outAt;
  const safe = live && !out && now < safeAt;
  cls('game', 'out', out);
  cls('game', 'safe', safe);
  text('outTitle', t(me?.role === 'minion' ? 'turned' : 'outTitle'));
  text('outLeft', out ? String(Math.ceil((outAt - now) / 1000)) : '');
  text('safeNote', safe ? t('safe', Math.ceil((safeAt - now) / 1000)) : '');
  // The server reports 0 while a player is out; they return with full health.
  if (out) vitals(me, 0);
  else if (live && me?.health === 0 && me.role !== 'titan') vitals(me, me.full);
  if (live && s.mode === 'duel' && foe?.health === 0 && now >= c.out[foe.id]) bar('foeBar', foe, foe.full);
  return left;
}

/** The strip that says where to go now: lava first, then the open station. */
export function showTask(kind: '' | 'health' | 'charge' | 'lava' | 'ground' | 'blackout', title = '', detail = '', until = 0) {
  put('task', kind, (e) => {
    e.className = kind;
    e.hidden = !kind;
  });
  if (!kind) return;
  text('taskTitle', title);
  text('taskText', detail);
  text('taskLeft', String(Math.max(0, Math.ceil((until - performance.now()) / 1000))));
}

export const titleOf = (p: Player) => (p.title === null ? '' : t(`title${p.title}` as Key));

/** A record as two numbers in the players' colours; the player's own comes first in reading order. */
export function tally(won: number, lost: number) {
  return [won, lost].map((n, i) => {
    const b = document.createElement('b');
    b.className = i ? 'lost' : 'won';
    b.textContent = String(n);
    return b;
  });
}

export const accuracy = (p: Player) => (p.shots ? `${Math.round((p.hits / p.shots) * 100)}%` : '0%');
function table(rows: (string | number)[][], mark: (row: number) => string = () => '') {
  $('stats').replaceChildren(...rows.map((cells, r) => {
    const tr = document.createElement('tr');
    tr.className = mark(r);
    cells.forEach((c, i) => {
      const cell = document.createElement(r && i ? 'td' : 'th');
      cell.textContent = String(c);
      tr.append(cell);
    });
    return tr;
  }));
}

/** Hunts are won by a side; converted hunters share the Titan's win. */
export const outcome = (s: RoomState, me: Player): 'win' | 'lose' | 'draw' =>
  s.mode === 'hunt' ? ((s.side === 'hunters') === (me.role === 'hunter') ? 'win' : 'lose') : s.winner === null ? 'draw' : s.winner === me.id ? 'win' : 'lose';

/** `s` is the finished round, `now` the room as it is at the moment. */
export function renderResults(s: RoomState, me: Player, now: RoomState) {
  const hunt = s.mode === 'hunt';
  $('results').className = `${outcome(s, me)} ${s.mode}`;
  $('verdict').textContent = t(outcome(s, me));
  const foe = s.players.find((p) => p.id !== me.id);
  if (hunt) {
    $('final').textContent = t(s.side === 'hunters' ? 'titanDown' : s.players.some((p) => p.role === 'hunter') ? 'titanHeld' : 'allFell');
    const order = [...s.players].sort((a, b) => Number(b.role === 'titan') - Number(a.role === 'titan') || b.hits - a.hits);
    table([['', t('hits'), t('elims'), t('accuracy')], ...order.map((p) => [p.name, p.hits, p.elims, accuracy(p)])],
      (r) => (r ? `${order[r - 1].role} ${order[r - 1].id === me.id ? 'self' : ''}` : ''));
  } else if (foe) {
    $('final').replaceChildren(...[me, foe].map((p) => {
      const b = document.createElement('b');
      b.textContent = String(p.elims);
      return b;
    }));
    table([['', me.name, foe.name], [t('elims'), me.elims, foe.elims], [t('hits'), me.hits, foe.hits], [t('accuracy'), accuracy(me), accuracy(foe)]]);
  }
  const crowned = [...now.players, ...s.players].find((p) => p.title !== null && s.players.some((q) => q.id === p.id));
  $('crown').hidden = !crowned;
  if (crowned) {
    $('crownTitle').textContent = titleOf(crowned);
    $('crownWho').textContent = t('titleFor', crowned.name);
  }
  const past = hunt ? undefined : rivalOf(foe?.tag);
  $('head').hidden = !past;
  if (past) $('head').replaceChildren(t('head', past.name), ...tally(past.won, past.lost));
  // Someone leaving or joining reopens the room.
  const same = now.phase === 'over';
  const mine = !!now.players.find((p) => p.id === me.id)?.ready;
  const ready = now.players.filter((p) => p.ready).length;
  $('rematchNote').textContent = !same ? (hunt ? t('changed') : t('foeGone', foe?.name ?? ''))
    : hunt ? (ready ? t('readyCount', ready, now.players.length) : '')
    : mine ? t('waitFor', foe?.name ?? '') : ready ? t(outcome(s, me) === 'win' ? 'foeRevenge' : 'foeWants', foe?.name ?? '') : '';
  $('rematch').textContent = !same ? t('back') : mine ? t('cancel') : t(!hunt && outcome(s, me) === 'lose' ? 'revenge' : 'rematch');
}
