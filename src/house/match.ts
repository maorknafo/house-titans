import { announce, hush, type Line, Story } from '../announcer';
import { banner } from '../banner';
import { buzz } from '../device';
import { accuracy, type Clocks, clocks, outcome, tally, titleOf } from '../hud';
import { type Key, t } from '../i18n';
import { type Boost, type Game, GAMES, type HitEvent, isBot, type NetError, type Player, type Room, type RoomState } from '../net';
import { prefs } from '../prefs';
import { FEATS, type Feats, finish, type Gain, look, readLook } from '../progress';
import { badge, showGain } from '../ranks';
import { record, rivalOf } from '../rivals';
import { sfx } from '../sound';
import type { OwnWeapon } from '../weapons/rig';
import { best, DAILY_BOTS, type Daily, dateText, keep, link as dailyLink, points, stars, STARS, type Target } from './daily';
import type { Crew, Level } from './bots';
import { allied, Arena, roleIn, weaponIn } from './arena';
import { Link } from './link';
import { type Lying, sign, TINT } from './powers';
import { RACE_STEPS, RUSH_MS } from './rules';
import { COLORS } from './people';
import type { Walk } from './walk';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const JITTER_MS = 60;
/** How long the last blow of a hunt is watched before the results. */
const WATCH_MS = 2600;
/** Kept apart from the words around it, whatever its direction. */
const named = (who: Target) => `\u2068${who.name || t('guest')}\u2069`;
const LEVELS: Level[] = ['easy', 'normal', 'hard'];
const SEATS = 'house-titans-bots';
const LIKED = 'house-titans-solo';
/** How this player likes to meet the computer. */
const liked = (): { count: number; level: Level; game: Game | 'party' } => {
  let was: { count?: unknown; level?: unknown; game?: unknown } = {};
  try {
    was = JSON.parse(localStorage.getItem(LIKED) ?? '{}');
  } catch { /* first time */ }
  return { count: Math.min(5, Math.max(1, Number(was.count) || 3)), level: LEVELS.includes(was.level as Level) ? (was.level as Level) : 'easy', game: was.game === 'party' || GAMES.includes(was.game as Game) ? (was.game as Game) : 'free' };
};
const save = (what: object) => {
  try {
    localStorage.setItem(LIKED, JSON.stringify({ ...liked(), ...what }));
  } catch { /* private mode */ }
};
/** The last round of an evening is over. */
const last = (s: RoomState) => !!s.party && s.phase === 'over' && s.party.round >= s.party.of;
const ICONS: Record<Game | 'party', string> = {
  party: 'M12 2l3 6.5 7 .8-5.200 4.700 1.500 7L12 17.500 5.700 21l1.500-7L2 9.300l7-.8z',
  free: 'M12 3v5M12 16v5M3 12h5M16 12h5M12 6.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11z',
  crown: 'M3 19 2 7l5.500 4.500L12 4l4.500 7.500L22 7l-1 12z',
  one: 'M13 2 5 13.500h6L9.500 22 19 9.500h-6.500z',
  arms: 'M2 8h17v5h-6l-1 3H9l-1 4H4l1-7H2zM19 9.500h3',
  dark: 'M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500z',
  hunt: 'M12 2l8 4.500v8.500L16 21H8l-4-6V6.500zM6 11h12v3H6z',
};
const picture = (game: Game | 'party') => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[game]);
  svg.append(path);
  return svg;
};
/** Time to read the table before the next round. */
const NEXT_MS = 12000;
type Phase = 'alone' | 'lobby' | 'count' | 'live' | 'over';

/** A round between friends in a random house: what the screen shows, and what happens when. The server decides. */
export class Match {
  /** Set by the page, which owns the room and the houses. */
  weapon: () => OwnWeapon = () => 'pulse';
  /** Set while this is the challenge of the day. */
  daily: Daily | null = null;
  target: Target | null = null;
  private record = false;
  /** What lies in the house, by the clock of this phone. */
  private lying: (Lying & { open: number; close: number })[] = [];
  private boosts: Record<string, { kind: Boost; until: number }> = {};
  private news = '';
  private dark = false;
  private rush = false;
  /** What this player did in this round, for the missions. */
  private feats: Feats = { ...FEATS };
  private row = 0;
  private gain: Gain | null = null;
  /** A rank and colours the server was told about. */
  private told = 0;
  /** When the last news of the room arrived. */
  private heardAt = 0;
  private podium = '';
  /** The last blow was watched to its end. */
  onWatched: () => void = () => {};
  private s: RoomState | null = null;
  private walk: Walk | null = null;
  private arena: Arena | null = null;
  private link: Link | null = null;
  private clock: Clocks | null = null;
  private phase: Phase = 'alone';
  /** The finished round stays on screen when the room changes. */
  private ended: RoomState | null = null;
  private pending: { x: number; z: number; yaw: number } | null = null;
  private lastShot = -1e9;
  private streak = 0;
  private streakAt = 0;
  private second = -1;
  private asked = 0;
  private noteTimer = 0;
  private wasOut = false;
  private busy = false;
  private loading = 0;
  private readonly story = new Story();
  private ending = 0;
  /** The winning side was announced at the last blow. */
  private watched = false;
  /** When the next round of an evening begins by itself, and when the server was last asked again. */
  private goesAt = 0;
  private nudged = 0;
  /** Set while the server hears about another weapon or another way to play. */
  private arming = false;
  /** The computer players this phone brought along. */
  private crew: Crew | null = null;

  constructor(private readonly room: Room) {
    $('partyReady').addEventListener('click', () => void this.ready());
    $('endReady').addEventListener('click', () => void this.ready());
    $('endShare').addEventListener('click', () => void this.share());
    for (const id of ['partyGame', 'endGame']) $(id).addEventListener('click', () => this.choose());
    $('botMore').addEventListener('click', () => void this.bots(1));
    $('botLess').addEventListener('click', () => void this.bots(-1));
    for (const level of LEVELS) $(`level_${level}`).addEventListener('click', () => {
      if (this.crew) this.crew.level = level;
      save({ level });
      sfx.slide();
      this.render();
    });
    window.setInterval(() => this.tick(), 100);
  }

  private get me() {
    return this.s?.players.find((p) => p.id === this.room.me);
  }
  private player(id: string) {
    return this.s?.players.find((p) => p.id === id);
  }
  private color(p: Player) {
    return COLORS[(p.slot - 1) % COLORS.length];
  }
  private get hunting() {
    return !!this.s && this.s.mode === 'hunt';
  }
  /** In a hunt only the side matters: cyan for this player's own, orange for the others. */
  private side(s: RoomState, p: Player) {
    const me = s.players.find((q) => q.id === this.room.me);
    return s.mode === 'hunt' && s.phase !== 'lobby' && me ? (p === me || allied(s, me, p) ? 'var(--charge)' : 'var(--signal)') : this.color(p);
  }
  /** Weapons change with every rival taken out. */
  private get racing() {
    return this.s?.game === 'arms' && this.s.phase === 'live';
  }
  /** Points of a round by now: the crown counts also between two messages. */
  private score(s: RoomState, p: Player) {
    if (s.game !== 'crown') return p.elims;
    const now = Math.min(performance.now(), this.clock?.end ?? 0);
    return p.score + (s.phase === 'live' && s.crown === p.id ? Math.max(0, Math.floor((now - this.heardAt) / 1000)) : 0);
  }
  private scoreText(s: RoomState, p: Player) {
    return s.game === 'arms' ? `\u2066${Math.min(p.elims, RACE_STEPS)}/${RACE_STEPS}\u2069` : String(this.score(s, p));
  }
  /** What this player holds now. */
  private get weaponNow() {
    const { s, me } = this;
    return s && me && (roleIn(s, me) === 'titan' || this.racing) ? weaponIn(s, me) : this.choice;
  }
  /** The end of a hunt is on screen, and the house must stay. */
  get watching() {
    return !!this.ending;
  }
  private get out() {
    return this.phase === 'live' && !!this.clock && performance.now() < (this.clock.out[this.room.me] ?? 0);
  }
  get stats() {
    return this.link?.stats ?? '';
  }

  /** A house is on its way: 0 to 1. The results show it on the button. */
  progress(part: number) {
    this.loading = part;
    this.render();
  }

  /** The house of the room is ready to walk in. */
  enter(walk: Walk, lite: boolean) {
    this.walk = walk;
    this.loading = 1;
    if (!this.s) return;
    this.link ??= this.connect();
    const arena = (this.arena = walk.arena = new Arena(walk, this.link, lite));
    arena.onAim = (on) => $('houseAim').classList.toggle('on', on && this.phase === 'live');
    arena.onTrigger = () => void this.shoot();
    arena.onReady = () => this.render();
    arena.set(this.s, this.room.me);
    walk.hold(this.weaponNow);
    if (this.pending) this.put();
    arena.onFrame = (dt, now) => this.step(dt, now);
    this.crew?.enter(walk.world.layout);
    this.follow();
  }

  private step(dt: number, now: number) {
    const { crew, link } = this;
    if (!crew || !link) return;
    crew.step(dt);
    for (const [id, b] of crew.bots) link.local(id, now, b.told);
  }

  /** The house is being replaced; the room and its connections stay. */
  empty() {
    this.walk = this.arena = null;
    this.crew?.enter(null);
    this.loading = 0;
    this.render();
  }

  private connect() {
    const link = new Link(this.room, (id) => !!this.player(id));
    link.me = () => {
      const b = this.pending ?? this.walk?.body ?? { x: 1, z: -1, yaw: 0 };
      return { x: b.x, z: b.z, yaw: b.yaw, pitch: this.walk?.body?.pitch ?? 0, shots: this.arena?.shots ?? 0, end: this.arena?.end ?? [0, 0, 0] };
    };
    link.onPut = (x, z, yaw) => {
      this.pending = { x, z, yaw };
      // Those who are out stay where they fell until they return.
      if (!this.out) this.put();
    };
    link.own = (id) => !!this.crew?.has(id);
    link.bot = (id) => {
      const p = this.player(id);
      return !!p && isBot(p);
    };
    link.onShot = (id, end) => {
      if (this.phase !== 'live') return;
      this.arena?.shot(id, end);
      const at = this.crew && !this.crew.has(id) && this.crew.where(id);
      if (at) this.crew!.noise(id, at);
    };
    return link;
  }

  private put() {
    if (!this.walk?.body || !this.pending) return;
    this.walk.body.put(this.pending.x, this.pending.z, this.pending.yaw);
    this.walk.body.pitch = -0.04;
    this.pending = null;
  }

  state(s: RoomState) {
    const before = this.s;
    this.s = s;
    this.heardAt = performance.now();
    if (!before && !this.room.server.solo) void this.regain(s);
    this.crew?.state(s);
    this.powers(before, s);
    this.prizes(before, s);
    // The last look at a round is its result. A new house may already be on the way.
    if (s.phase === 'over') this.ended = s;
    const early = !!this.clock && this.clock.end - performance.now() > 400;
    this.clock = clocks(s);
    // A hunt decided by a hit: everyone sees the fall before the results.
    if (this.phase === 'live' && !this.ending && s.phase === 'over' && s.mode === 'hunt' && before?.phase === 'live' && early) this.lastBlow(s);
    this.arena?.set(s, this.room.me);
    this.arm();
    this.follow();
  }

  /** The weapon of the day, or the player's own. */
  private get choice() {
    return this.daily?.weapon ?? this.weapon();
  }

  private async share() {
    const { daily: d, ended } = this;
    const me = ended?.players.find((p) => p.id === this.room.me);
    if (!d || !me) return;
    const n = Math.max(points(me), best(d.day)?.points ?? 0);
    const url = dailyLink(d.day, n, me.name);
    const text = t('dailyText', dateText(d.day), '⭐'.repeat(stars(n)), n);
    try {
      if (navigator.share) return await navigator.share({ title: 'House Titans', text, url });
      await navigator.clipboard.writeText(`${text}\n${url}`);
      $('endShare').textContent = t('copied');
      window.setTimeout(() => ($('endShare').textContent = t('dailyShare')), 1800);
    } catch { /* the player closed the share sheet */ }
  }

  /** The crown went to someone else, or a race brought another weapon. */
  private prizes(before: RoomState | null, s: RoomState) {
    if (this.phase !== 'live' || !before || before.round !== s.round || s.phase !== 'live') return;
    if (s.crown && s.crown !== before.crown) {
      const mine = s.crown === this.room.me;
      if (mine) sfx.power('gold');
      else sfx.station();
      buzz(mine ? [40, 40, 120] : [40]);
      this.note(mine ? t('got_crown') : t('lostCrown', this.player(s.crown)?.name ?? ''), mine, 1500);
    }
    const was = before.players.find((p) => p.id === this.room.me);
    const { me } = this;
    if (s.game === 'arms' && me && was && was.weapon !== me.weapon) {
      sfx.power('fast');
      this.note(t('gotWeapon', t(me.weapon)), true, 1500);
    }
  }

  private powers(before: RoomState | null, s: RoomState) {
    const now = performance.now();
    const was = this.lying;
    this.lying = (s.phase === 'live' ? s.powers ?? [] : []).map((p) => ({ n: p.n, kind: p.kind, x: p.x ?? 0, z: p.z ?? 0, open: now + p.opensIn, close: p.closesIn === null ? Infinity : now + p.closesIn }));
    this.boosts = Object.fromEntries(s.players.filter((p) => p.boost).map((p) => [p.id, { kind: p.boost!, until: now + p.boostIn }]));
    const me = this.me;
    const old = before?.players.find((p) => p.id === this.room.me);
    if (this.phase !== 'live' || !me || !old || before!.round !== s.round) return;
    // Mine, if it was within reach and did something.
    const took = was.find((w) => w.open <= now && !this.lying.some((l) => l.n === w.n && l.open <= now + 200)
      && (w.kind === 'health' ? me.health > old.health && !old.outIn : me.boost === w.kind && me.boostIn > Math.max(old.boostIn, 7000)));
    if (!took || took.kind === 'dark' || took.kind === 'crown') return;
    this.feats.powers++;
    if (took.kind === 'gold') this.feats.gold++;
    sfx.power(took.kind);
    buzz([30, 30, 70]);
    this.note(t(`got_${took.kind}`), true, 1500);
    const flash = $('houseRed');
    flash.animate([{ opacity: 0.35, filter: 'hue-rotate(140deg)' }, { opacity: 0, filter: 'hue-rotate(140deg)' }], { duration: 420 });
  }

  /** Powers and events run by the clock, between two messages of the server. */
  private happenings(now: number) {
    const live = this.phase === 'live' && !this.watching;
    const open = live ? this.lying.filter((p) => p.open <= now && p.close > now) : [];
    this.arena?.powers.set(open.filter((p) => p.kind !== 'dark'), now);
    const cut = open.find((p) => p.kind === 'dark');
    const gold = open.find((p) => p.kind === 'gold');
    const { walk, clock } = this;
    if (!!cut !== this.dark) {
      this.dark = !!cut;
      $('house').classList.toggle('dark', this.dark);
      if (cut) {
        sfx.blackout();
        if (this.s?.game !== 'dark') announce('power', 300);
      } else if (live) sfx.back();
    }
    if (walk?.world) {
      // The lamps stutter, then go out; and come back at once.
      const age = cut ? now - cut.open : 0;
      const want = !cut ? 1 : age < 700 && !prefs.lessFlash ? (Math.sin(age / 23) * Math.sin(age / 61) > 0.1 ? 0.8 : 0.24) : 0.3;
      if (walk.world.dim !== want) walk.world.darken(want);
    }
    const rush = live && this.s?.game !== 'one' && !!clock && clock.end - now < RUSH_MS && clock.end > now;
    if (rush && !this.rush) {
      this.big(t(this.hunting ? 'rushHunt' : 'rush'));
      sfx.giant();
      announce(this.hunting ? 'rushHunt' : 'rush', 200);
    }
    this.rush = rush;
    $('house').classList.toggle('rush', rush);
    const prize = gold ?? open.find((p) => p.kind === 'crown');
    const room = prize && walk?.world ? walk.world.layout.rooms[walk.world.roomAt(prize.x, prize.z)]?.name.replace(/_.*/, '') : '';
    const king = live && this.s?.crown ? this.player(this.s.crown) : undefined;
    const news = king ? (king.id === this.room.me ? t('crownMine') : t('crownAt', king.name)) : prize ? t(gold ? 'goldIn' : 'crownIn', room ? t(room as Key) : '') : cut && this.s?.game !== 'dark' ? t('darkNow') : rush ? '×2' : '';
    if (news !== this.news) {
      this.news = news;
      $('houseNews').textContent = news;
      $('houseNews').className = prize || king ? 'gold' : '';
      if (gold) {
        sfx.station();
        announce('gold', 200);
        buzz([40, 60, 40]);
      }
    }
    const mine = live && !this.out ? this.boosts[this.room.me] : undefined;
    const on = !!mine && mine.until > now;
    if (walk?.body) walk.body.pace = on && mine.kind === 'fast' ? 1.4 : 1;
    const chip = $('houseBoost');
    if (chip.hidden === on) chip.hidden = !on;
    if (on) {
      chip.style.setProperty('--b', `#${TINT[mine.kind].toString(16).padStart(6, '0')}`);
      chip.querySelector('path')!.setAttribute('d', sign(mine.kind));
      chip.querySelector('span')!.textContent = t(`boost_${mine.kind}`);
      chip.querySelector('i')!.style.transform = `scaleX(${Math.min(1, (mine.until - now) / 10000)})`;
    }
  }
  private aura(id: string, now: number) {
    const b = this.boosts[id];
    return b && b.until > now ? TINT[b.kind] : undefined;
  }

  /** The others see the rank and the colours. An older server has no place for them. */
  dress() {
    const { me } = this;
    const mine = look();
    if (!me || me.look === undefined || me.look === mine || this.told === mine) return;
    this.told = mine;
    void this.room.look(mine).catch(() => window.setTimeout(() => (this.told = 0), 5000));
  }

  /** The weapon in hand follows the choice and the role, and the others are told. */
  arm() {
    const { s, me } = this;
    if (!s || !me) return;
    this.dress();
    this.walk?.hold(this.weaponNow);
    if (this.arming || s.phase === 'live' || me.weapon === this.choice) return;
    this.arming = true;
    void this.room.arm(this.choice).catch(() => {}).then(() => {
      this.arming = false;
      // Changed again in the meantime.
      if (this.s?.phase !== 'live' && this.me && this.me.weapon !== this.choice) window.setTimeout(() => this.arm(), 1500);
    });
  }

  /** Computer players are made when somebody first asks for them. */
  private async gather() {
    if (this.crew) return this.crew;
    const { Crew } = await import('./bots');
    const crew = (this.crew ??= new Crew(this.room.server));
    crew.level = this.daily ? 'normal' : liked().level;
    crew.onState = (s) => this.crew === crew && this.room.accept(s);
    crew.others = (id) => {
      if (id === this.room.me) return this.walk?.body ?? null;
      const t = this.link?.tracks.get(id);
      return t?.known ? t.read(performance.now()) : null;
    };
    if (this.walk) crew.enter(this.walk.world.layout);
    if (this.s) crew.state(this.s);
    return crew;
  }

  /** Against the computer: as many and as good as last time. */
  async solo() {
    const { count, game } = this.daily ? { count: DAILY_BOTS, game: 'free' as const } : liked();
    const crew = await this.gather();
    while (crew.size < count) await crew.add('', t('botNames').split(','));
    if (game !== 'free') await this.room.game(game);
    this.render();
  }

  private async bots(by: 1 | -1) {
    const { s } = this;
    if (this.busy || !s) return;
    this.busy = true;
    try {
      const crew = await this.gather();
      if (by > 0) await crew.add(s.code, t('botNames').split(','));
      else await crew.remove();
      sfx.slide();
      if (this.room.server.solo) save({ count: crew.size });
      else sessionStorage.setItem(SEATS, JSON.stringify({ code: s.code, seats: crew.saved }));
    } catch (e) {
      this.note(t((e as NetError).code === 'full' ? 'full' : 'noLink'));
    } finally {
      this.busy = false;
      this.render();
    }
  }

  /** The page was loaded again in the middle of a room. */
  private async regain(s: RoomState) {
    try {
      const { code, seats } = JSON.parse(sessionStorage.getItem(SEATS) ?? '{}');
      if (code !== s.code || !seats?.length) return;
      (await this.gather()).restore(seats.filter((q: { p_player: string }) => s.players.some((p) => p.id === q.p_player)));
    } catch { /* nothing was kept */ }
  }

  private async play(game: Game | 'party') {
    if (this.busy || !this.s) return;
    this.busy = true;
    try {
      await this.room.game(game);
      if (this.room.server.solo) save({ game });
    } catch {
      this.note(t('noLink'));
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private lastBlow(s: RoomState) {
    this.watched = true;
    const fell = s.side === 'hunters';
    const titan = s.players.find((p) => p.role === 'titan');
    if (fell && titan) this.arena?.burst(titan.id);
    announce(fell ? 'titanDown' : 'titanRules', 250);
    sfx.eliminate();
    buzz([60, 40, 260]);
    banner($('house'), t(fell ? 'titanDown' : 'allFell'), '');
    this.ending = window.setTimeout(() => {
      this.ending = 0;
      this.follow();
      this.onWatched();
    }, WATCH_MS);
  }

  leave() {
    this.crew?.leave();
    this.crew = null;
    this.lying = [];
    this.boosts = {};
    this.happenings(0);
    this.daily = this.target = null;
    this.gain = null;
    this.told = 0;
    this.podium = '';
    this.link?.close();
    this.link = null;
    this.arena?.dispose();
    if (this.walk) this.walk.arena = null;
    this.arena = this.walk = this.s = this.ended = this.clock = this.pending = null;
    this.phase = 'alone';
    clearTimeout(this.ending);
    this.ending = 0;
    hush();
    $('house').querySelector('.banner')?.remove();
    this.lastShot = -1e9;
    this.render();
  }

  /** Moves the screen to where the room is. */
  private follow() {
    const { s } = this;
    if (!s) return;
    if (this.ending) return this.tick();
    const now = performance.now();
    let next: Phase = s.phase === 'live' ? (this.clock!.start > now + 30 ? 'count' : 'live') : s.phase === 'over' ? 'over' : this.phase === 'over' ? 'over' : 'lobby';
    const was = this.phase;
    // The clock itself opens the round, with everything that belongs to it.
    if (was === 'count' && next === 'live') next = 'count';
    this.phase = next;
    if (next !== was) {
      this.second = -1;
      this.streak = 0;
      this.wasOut = false;
      if (next === 'count') {
        this.ended = null;
        this.feats = { ...FEATS };
        this.row = 0;
        $('houseFeed').replaceChildren();
        $('house').querySelector('.banner')?.remove();
        this.story.reset();
        hush();
        $<HTMLDialogElement>('weaponSheet').close();
        sfx.giant();
        if (this.me?.role === 'titan') buzz([200, 80, 200]);
      }
      if (next === 'over' && this.ended && (was === 'live' || was === 'count')) {
        const me = this.ended.players.find((p) => p.id === this.room.me);
        if (me) {
          const how = outcome(this.ended, me);
          if (this.daily) this.record = keep(this.daily.day, points(me));
          const got = this.daily ? stars(points(me)) : 0;
          this.gain = finish(`${me.id}/${this.ended.round}`, { ...this.feats, won: this.daily ? got > 0 : how === 'win', elims: me.elims, hits: me.hits, points: points(me) + (this.ended.game === 'crown' ? me.score * 5 : 0),
            crown: this.ended.game === 'crown' ? me.score : 0, party: Number(last(this.ended)), hunt: this.ended.mode === 'hunt',
            friends: this.ended.players.some((p) => p !== me && !isBot(p)), stars: got, weapon: roleIn(this.ended, me) === 'titan' || this.ended.game === 'arms' ? null : me.weapon });
          showGain($('endGain'), this.gain, true);
          this.dress();
          // An evening ends with its own winner.
          const top = last(this.ended) ? this.ended.players.every((p) => p.stars <= me.stars) : null;
          const good = this.daily ? (this.record ? 'win' : 'draw') : top === null ? how : top ? 'win' : 'draw';
          sfx.over(good);
          const verdict: Line = how === 'win' ? 'victory' : how === 'lose' ? 'defeat' : 'draw';
          if (this.daily) this.record && announce('victory', 700);
          else if (top !== null) top && announce('victory', 700);
          else announce(this.ended.mode === 'hunt' && !this.watched ? (this.ended.side === 'hunters' ? 'titanDown' : 'titanRules') : verdict, 700);
          // A rivalry is between two.
          const [foe, more] = this.ended.players.filter((p) => p !== me);
          if (foe && !isBot(foe) && !more && this.ended.mode === 'duel') record(`${me.id}/${this.ended.round}`, foe.tag, foe.name, how);
        }
        this.watched = false;
        buzz([80, 60, 160]);
      }
    }
    if (this.link) this.link.live = next === 'live' || next === 'count';
    this.tick();
    this.render();
  }

  private tick() {
    const { s, clock, walk, phase } = this;
    if (!s || !clock) return;
    const now = performance.now();
    if (phase === 'count' && now >= clock.start) {
      this.phase = 'live';
      this.big(t('go'));
      sfx.go();
      buzz([120]);
      announce(this.hunting ? 'hunt' : s.round % 2 ? 'start' : 'start2', 350);
      this.render();
    }
    const out = this.out;
    if (this.phase === 'live') {
      if (this.wasOut && !out) {
        this.put();
        sfx.back();
        buzz([60]);
      }
      if (out !== this.wasOut) {
        this.wasOut = out;
        this.render();
      }
    }
    for (const p of s.players) this.arena?.mood(p.id, this.phase === 'live' && (now < clock.out[p.id] || (this.watching && p.role === 'titan' && !p.health)), this.phase === 'live' && now < clock.safe[p.id], this.phase === 'live' ? this.aura(p.id, now) : undefined);
    this.happenings(now);
    if (walk) {
      walk.frozen = this.phase === 'count' || this.phase === 'over' || out || this.watching;
      walk.down = out || (this.watching && this.me?.role === 'titan' && !this.me.health);
    }
    this.onward(now);
    const at = this.phase === 'count' ? clock.start : clock.end;
    const left = Math.max(0, Math.ceil((at - now) / 1000));
    if (this.phase === 'count' && left !== this.second) {
      this.big(String(left));
      sfx.beep();
    }
    if (this.phase === 'live' && !this.watching) {
      if (left === 60 && this.second === 61) announce('lastMinute');
      $('houseClock').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      $('houseClock').classList.toggle('last', left <= 10);
      // The rule for a while, then only its name.
      const game = this.daily ? null : s.game;
      const goal = !game ? '' : now < clock.start + 9000 ? t(`rule_${game}`) : t(`game_${game}`);
      if ($('houseGoal').textContent !== goal) $('houseGoal').textContent = goal;
      if (left <= 10 && left > 0 && left !== this.second) sfx.beep();
      if (out) $('houseOutLeft').textContent = String(Math.ceil((clock.out[this.room.me] - now) / 1000));
      const safe = !out && now < clock.safe[this.room.me];
      $('houseSafe').textContent = safe ? t('safe', Math.ceil((clock.safe[this.room.me] - now) / 1000)) : '';
      if (!left && now - this.asked > 700) {
        this.asked = now;
        void this.room.sync();
      }
      const me = this.me;
      if (me) this.vitals(out ? 0 : me.health || me.full, me.full);
    }
    if (left !== this.second && this.phase === 'live' && s.game === 'crown' && s.crown) this.scores(s);
    this.second = left;
  }

  /** Between the rounds of an evening nobody has to press, and nobody holds up the others. */
  private onward(now: number) {
    const { s, me, ended } = this;
    if (!s || !me || this.phase === 'count' || this.phase === 'live') return void (this.goesAt = 0);
    const { party } = s;
    const here = this.loading >= 1 && !!this.arena?.everyoneHere;
    const between = this.phase === 'over' && !!ended && !!party && party.round > 0 && party.round < party.of && s.players.length > 1;
    $('endReady').classList.toggle('soon', between);
    if (!between || me.ready || !here || document.hidden) this.goesAt = 0;
    else {
      this.goesAt ||= now + NEXT_MS;
      const text = t('nextIn', Math.max(0, Math.ceil((this.goesAt - now) / 1000)));
      if (!this.busy && $('endReady').textContent !== text) $('endReady').textContent = text;
      if (now >= this.goesAt && !this.busy) {
        this.goesAt = 0;
        void this.ready();
      }
    }
    // Everybody who is still here is ready: the server may not have noticed that someone went away.
    if (me.ready && now - this.nudged > 3000 && s.players.some((p) => !p.online) && s.players.filter((p) => p.online).length > 1 && s.players.every((p) => p.ready || !p.online)) {
      this.nudged = now;
      void this.room.ready(true).catch(() => {});
    }
  }

  private vitals(health: number, full: number) {
    const bar = $('houseBarIn');
    bar.style.transform = `scaleX(${health / full})`;
    $('houseHealth').textContent = String(health);
    $('house').classList.toggle('low', health > 0 && health <= full * 0.4);
  }

  private big(text: string) {
    const e = $('houseBig');
    e.textContent = text;
    e.className = text.length > 5 ? 'long' : '';
    e.getAnimations().forEach((a) => a.cancel());
    e.animate([{ opacity: 0, transform: 'scale(1.6)' }, { opacity: 1, transform: 'none', offset: 0.18 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: 950, easing: 'ease-out', fill: 'forwards' });
  }

  private note(text: string, good = false, ms = 850) {
    const e = $('houseNote');
    e.textContent = text;
    e.className = good ? 'good' : '';
    clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => (e.textContent = ''), ms);
  }

  private async shoot() {
    const { clock, me, arena } = this;
    const now = performance.now();
    if (this.phase !== 'live' || this.watching || this.out || !clock || !me || !arena || now >= clock.end || now - this.lastShot < me.cooldownMs + JITTER_MS) return;
    this.lastShot = now;
    const weapon = this.weaponNow;
    const shot = arena.shoot(weapon);
    if (this.walk) this.crew?.noise(me.id, this.walk.body);
    $('houseLoadRing').animate([{ strokeDashoffset: 100 }, { strokeDashoffset: 0 }], { duration: me.cooldownMs + JITTER_MS });
    if (me.cooldownMs > 700) window.setTimeout(() => this.phase === 'live' && !this.out && sfx.ready(weapon), me.cooldownMs);
    const them = shot.target ? this.player(shot.target) : undefined;
    const guarded = !!them && now < clock.safe[them.id];
    if (guarded) {
      sfx.miss();
      this.note(t('targetSafe', them.name));
    } else if (them) {
      this.streak = now - this.streakAt < 3500 ? this.streak + 1 : 1;
      this.streakAt = now;
      arena.hit(them.id, shot.x, shot.z);
      sfx.impact(this.streak, weapon);
      buzz([25, 30, 55]);
      this.note(this.streak > 1 ? t('streak', this.streak) : t('hit'), true);
      $('houseAim').animate([{ transform: 'scale(1.35)' }, { transform: 'none' }], 180);
    } else this.streak = this.row = 0;
    try {
      const r = await this.room.fire(shot.target, shot.x, shot.z, shot.dir, shot.end, shot.seen);
      if (them && !r.ok) this.row = 0;
      if (them && !guarded && !r.ok) this.note(t('notCounted'));
    } catch (e) {
      if (them) this.note(t('noLink'));
      if ((e as NetError).code === 'gone') void this.room.sync();
    }
  }

  hit(h: HitEvent) {
    this.crew?.hit(h.by, h.target);
    if (this.phase !== 'live') return;
    if (h.by === this.room.me) {
      this.feats.row = Math.max(this.feats.row, ++this.row);
      if (this.dark) this.feats.dark++;
      if (this.rush && h.out) this.feats.rush++;
    }
    if (h.out && h.state.phase === 'live') {
      const line = this.story.tell(h, this.room.me);
      if (line) announce(line, 450);
    }
    const [by, them] = [this.player(h.by), this.player(h.target)];
    const mine = h.by === this.room.me;
    const source = this.arena?.at(h.by);
    if (h.target !== this.room.me && !mine && source) this.arena?.hit(h.target, source.x, source.z);
    if (h.out && by && them) {
      const li = document.createElement('li');
      const name = (p: Player) => {
        const b = document.createElement('b');
        b.style.color = this.side(h.state, p);
        b.textContent = p.name;
        return b;
      };
      li.append(name(by), ` ✕ `, name(them), h.was === 'hunter' ? ` ${t('nowTitans')}` : '');
      $('houseFeed').append(li);
      while ($('houseFeed').children.length > 3) $('houseFeed').firstElementChild!.remove();
      window.setTimeout(() => li.remove(), 5000);
    }
    if (mine && h.out) {
      sfx.eliminate();
      buzz([60, 40, 200]);
      if (!this.watching) this.big(t('elim'));
    } else if (h.out && h.was === 'hunter' && h.target !== this.room.me) sfx.giant();
    if (h.target !== this.room.me) return;
    this.streak = 0;
    sfx.hurt();
    buzz([90, 40, 140]);
    if (h.out) sfx.shieldBreak();
    // An arc on the side the shot came from.
    const from = this.link?.tracks.get(h.by);
    const body = this.walk?.body;
    if (from?.known && body) {
      const p = from.read(performance.now());
      const angle = Math.atan2(-(p.x - body.x), -(p.z - body.z)) - body.yaw;
      this.walk?.jolt(angle);
      const arc = $('houseHurt');
      arc.style.rotate = `${-angle}rad`;
      arc.getAnimations().forEach((a) => a.cancel());
      arc.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1100, easing: 'ease-in' });
    }
    $('houseRed').animate([{ opacity: prefs.lessFlash ? 0.35 : 0.85 }, { opacity: 0 }], { duration: 480, easing: 'ease-out' });
  }

  private async ready() {
    if (this.busy || !this.s) return;
    // The others may have left while the results were on screen.
    if (this.s.phase !== 'live' && this.s.players.length < 2) {
      this.phase = 'lobby';
      this.ended = null;
      return this.render();
    }
    this.busy = true;
    try {
      await this.room.ready(!this.me?.ready);
    } catch {
      this.note(t('noLink'));
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private dailyEnd(d: Daily, me: Player) {
    const n = points(me);
    const got = stars(n);
    const { target } = this;
    const top = best(d.day);
    $('houseEnd').className = got ? 'win' : 'draw';
    $('endTitle').textContent = t('dailyPoints', n);
    [...$('endStars').children].forEach((e, i) => e.classList.toggle('on', i < got));
    $('endStars').setAttribute('aria-label', t('dailyStars', got));
    const passed = target && n > target.points;
    $('endWho').textContent = target ? t(passed ? 'dailyPassed' : 'dailyShort', named(target), passed ? n - target.points : target.points - n)
      : this.record ? t('dailyRecord') : top ? t('dailyBest', top.points) : '';
    const next = STARS[got];
    $('endCrown').textContent = next ? t('dailyMore', next - n) : t('dailyFull');
    $('endHead').hidden = false;
    $('endHead').textContent = t('dailyLine', me.elims, accuracy(me), top?.tries ?? 1);
  }

  private chip(p: Player, text: string, of: RoomState) {
    const { phase } = this;
    const li = document.createElement('li');
    li.style.setProperty('--c', this.side(of, p));
    li.classList.toggle('me', p.id === this.room.me);
    li.classList.toggle('rdy', p.ready);
    li.classList.toggle('bot', isBot(p));
    const name = document.createElement('span');
    name.textContent = p.name;
    const b = document.createElement('b');
    b.textContent = text;
    const seen = readLook(p.look);
    if (seen && phase !== 'live' && phase !== 'count') li.append(badge(seen.rank));
    li.append(name, b);
    return li;
  }

  /** In a hunt health tells who needs help; otherwise the points of the round. */
  private scores(s: RoomState) {
    const me = this.room.me;
    const hunt = this.hunting;
    const list = hunt ? s.players.filter((p) => p.role !== 'titan' && p.id !== me).sort((a, b) => Number(b.role === 'hunter') - Number(a.role === 'hunter') || a.slot - b.slot)
      : [...s.players].sort((a, b) => this.score(s, b) - this.score(s, a) || a.slot - b.slot);
    $('houseScore').replaceChildren(...list.map((p) => {
      const li = this.chip(p, hunt ? (p.health ? String(p.health) : '✕') : this.scoreText(s, p), s);
      li.classList.toggle('king', s.crown === p.id);
      return li;
    }));
  }

  /** The button with the game that comes next. */
  private offer(b: HTMLElement, s: RoomState, over = false) {
    const next = s.next ?? 'free';
    const { party } = s;
    const between = !!party && party.round > 0 && party.round < party.of;
    b.hidden = !!this.daily || !s.next;
    // A choice now would end the evening in the middle; whoever wants that goes back to the lobby.
    (b as HTMLButtonElement).disabled = over && between;
    const name = t(party && !between ? 'game_party' : `game_${next}`);
    const shown = party && !between ? 'party' : next;
    b.querySelector('svg')?.remove();
    b.append(picture(shown));
    b.children[0].textContent = between ? `${t('roundOf', party.round + 1, party.of)}: ${name}` : over ? t('nextGame', name) : name;
    b.children[1].textContent = t(party && !between ? 'rule_party' : `rule_${next}`);
  }

  private choose() {
    const { s } = this;
    if (!s) return;
    const now = s.party ? 'party' : s.next;
    $('gameList').replaceChildren(...(['party', ...GAMES] as const).map((game) => {
      const b = document.createElement('button');
      b.id = `game_${game}`;
      b.className = 'game';
      b.setAttribute('aria-pressed', String(game === now));
      b.disabled = game === 'hunt' && s.players.length < 3;
      const name = document.createElement('b');
      name.textContent = t(`game_${game}`);
      const rule = document.createElement('span');
      rule.textContent = t(b.disabled ? 'needThree' : `rule_${game}`);
      b.append(picture(game), name, rule);
      b.addEventListener('click', () => {
        $<HTMLDialogElement>('gameSheet').close();
        if (game !== now) void this.play(game);
      });
      return b;
    }));
    sfx.slide();
    $<HTMLDialogElement>('gameSheet').showModal();
  }

  /** The evening is over: the first three on their steps. */
  private evening(s: RoomState, me: Player | undefined) {
    const all = [...s.players].sort((a, b) => b.stars - a.stars || b.gain - a.gain || a.slot - b.slot);
    const top = all.filter((p) => p.stars === all[0].stars);
    $('houseEnd').className = `night ${me && top.includes(me) ? 'win' : 'draw'}`;
    $('endTitle').textContent = top.length > 1 ? t('partyTie') : top[0] === me ? t('partyMine') : t('partyOf', top[0].name);
    const key = `${s.code}/${s.round}`;
    if (this.podium !== key) {
      this.podium = key;
      $('endPodium').replaceChildren(...all.slice(0, 3).map((p) => {
        // Equal stars stand on the same step.
        const place = all.findIndex((q) => q.stars === p.stars) + 1;
        const li = document.createElement('li');
        li.className = `p${place}${p === me ? ' me' : ''}`;
        li.style.setProperty('--c', this.color(p));
        const name = document.createElement('span');
        name.textContent = p.name;
        const step = document.createElement('b');
        step.textContent = String(place);
        const sum = document.createElement('small');
        sum.textContent = t('starsN', p.stars);
        li.append(name, sum, step);
        return li;
      }));
    }
    return all.slice(3);
  }

  /** Draws everything that is not on a clock. */
  render() {
    const { s, phase } = this;
    const root = $('house');
    root.dataset.phase = phase;
    root.classList.toggle('out', this.out);
    root.classList.toggle('daily', !!this.daily);
    if (!s) return;
    const me = this.me;
    const hunt = this.hunting;
    const inRound = phase === 'count' || phase === 'live';
    root.classList.toggle('hunt', hunt && inRound);
    root.classList.toggle('titan', hunt && inRound && !!me && me.role !== 'hunter');
    const ready = s.players.filter((p) => p.ready).length;
    const here = this.loading >= 1 && !!this.arena?.everyoneHere;
    const chip = (p: Player, text: string, of = s) => this.chip(p, text, of);
    const solo = !!this.room.server.solo;
    const late = s.players.filter((p) => !p.ready && p.online && p.id !== me?.id).map((p) => p.name);
    const waiting = (alone: string) => (solo ? '' : s.players.length < 2 ? alone : me?.ready && late.length ? t('waitFor', late.join(', ')) : ready ? t('readyCount', ready, s.players.length) : '');
    if (phase === 'lobby') {
      $('houseParty').classList.toggle('solo', solo);
      this.offer($('partyGame'), s);
      $('partyTitle').textContent = this.daily ? `${t('daily')} ${dateText(this.daily.day)}` : t('openSolo');
      $('partyCode').textContent = s.code;
      const bots = s.players.filter(isBot).length;
      const own = this.crew?.size ?? 0;
      $('botCount').textContent = String(bots);
      $<HTMLButtonElement>('botMore').disabled = s.players.length >= s.maxPlayers;
      $<HTMLButtonElement>('botLess').disabled = own <= (solo ? 1 : 0);
      $('partyLevel').hidden = !own;
      for (const level of LEVELS) $(`level_${level}`).setAttribute('aria-pressed', String(level === this.crew?.level));
      $('partyList').replaceChildren(...s.players.map((p) => chip(p, isBot(p) ? t('computer') : solo ? '' : !p.online ? t('offline') : p.ready ? t('ready') : p.title !== null ? titleOf(p) : p.id === me?.id ? t('thisPhone') : t('inRoom'))));
      const foe = s.players.length === 2 ? s.players.find((p) => p !== me) : undefined;
      const past = rivalOf(foe?.tag);
      const rule = past ? (past.last === 'lose' ? t('owe', past.name) : t('headLine', past.name, past.won, past.lost)) : foe && s.next === 'free' ? t('goalMore') : '';
      const top = this.daily && best(this.daily.day);
      const goal = this.target ? t('dailyBeat', named(this.target), this.target.points) : top ? t('dailyBest', top.points) : '';
      $('partyNote').textContent = this.daily ? `${t('dailyRule', t(this.daily.weapon))}` : waiting(t('partyAlone')) || rule;
      $('partyGoal').textContent = goal;
      $('partyNote').classList.toggle('past', !!past && !ready);
      const b = $<HTMLButtonElement>('partyReady');
      b.hidden = s.players.length < 2;
      b.disabled = !here && !me?.ready;
      b.textContent = t(solo ? 'start' : me?.ready ? 'notReady' : 'imReady');
    }
    const card = inRound && !this.daily && (hunt || !!s.party || (!!s.game && s.game !== 'free'));
    root.classList.toggle('intro', card && !hunt);
    $('houseRound').textContent = inRound && s.party ? t('roundOf', s.party.round, s.party.of) : '';
    if (phase === 'count' || phase === 'live') {
      if (card && !hunt && s.game) {
        $('houseRole').className = '';
        $('houseRoleTitle').textContent = t(`game_${s.game}`);
        $('houseGoal').textContent = '';
        $('houseRoleText').textContent = t(`rule_${s.game}`);
      }
      const titan = hunt ? s.players.find((p) => p.role === 'titan') : undefined;
      if (titan) {
        $('houseTitanName').textContent = titan === me ? t('beTitan') : t('titanIs', titan.name);
        $('houseTitanHealth').textContent = String(titan.health);
        $('houseTitanIn').style.transform = `scaleX(${titan.health / titan.full})`;
        $('houseRole').className = titan === me ? 'titan' : '';
        $('houseRoleTitle').textContent = titan === me ? t('beTitan') : t('beHunter', titan.name);
        $('houseRoleText').textContent = t(titan === me ? 'beTitanText' : 'beHunterText');
      }
      if (this.daily && me) {
        const n = points(me);
        const next = STARS.find((v) => v > n);
        const [b, span] = $('housePoints').children;
        if (b.textContent !== String(n)) {
          b.textContent = String(n);
          if (n) b.animate([{ transform: 'scale(1.35)' }, { transform: 'none' }], 260);
        }
        const beat = this.target && this.target.points > n ? this.target : null;
        span.textContent = beat ? t('dailyBeat', named(beat), beat.points) : next ? t('dailyNext', next) : t('dailyFull');
      }
      $('houseOutTitle').textContent = t(me?.role === 'minion' ? 'turned' : 'outTitle');
      this.scores(s);
    }
    if (phase === 'over' && this.ended) {
      const was = this.ended;
      const mine = was.players.find((p) => p.id === this.room.me);
      const how = mine ? outcome(was, mine) : 'draw';
      $('houseEnd').className = how;
      $('endTitle').textContent = t(how);
      const winner = was.players.find((p) => p.id === was.winner);
      const hunted = was.mode === 'hunt' ? was.players.find((p) => p.role === 'titan') : undefined;
      $('endWho').textContent = was.mode === 'hunt' ? `${t(was.side === 'hunters' ? 'titanDown' : was.players.some((p) => p.role === 'hunter') ? 'titanHeld' : 'allFell')}. ${hunted ? t('endHunted', hunted.name) : ''}`
        : winner && winner !== mine ? t('winnerIs', winner.name) : '';
      const foe = was.mode === 'duel' && was.players.length === 2 ? was.players.find((p) => p !== mine) : undefined;
      const past = rivalOf(foe?.tag);
      $('endHead').hidden = !past;
      if (past) $('endHead').replaceChildren(t('head', past.name), ...tally(past.won, past.lost));
      const night = last(was);
      const party = was.party;
      $('endPodium').hidden = !night;
      const rest = night ? this.evening(was, mine) : null;
      if (party) $('endWho').textContent = `${t('roundOf', party.round, party.of)}. ${$('endWho').textContent}${night ? '' : ` ${t(was.mode === 'hunt' ? 'starsHunt' : 'starsRule')}`}`;
      const order = rest ?? [...was.players].sort((a, b) => (party ? b.stars - a.stars || b.gain - a.gain : Number(b === hunted) - Number(a === hunted) || this.score(was, b) - this.score(was, a)) || b.hits - a.hits);
      $('endList').replaceChildren(...order.map((p) => {
        const li = chip(p, party ? `${p.stars} ★` : this.scoreText(was, p), was);
        const small = document.createElement('small');
        const result = was.mode === 'hunt' ? '' : was.game === 'crown' ? `, ${t('crownFor', p.score)}` : `, ${t('elims')}: ${p.elims}`;
        small.textContent = party ? `\u2066+${p.gain}\u2069 ★${result}` : t('vsLine', p.hits, accuracy(p));
        li.append(small);
        const now = s.players.find((q) => q.id === p.id);
        li.classList.toggle('rdy', !!now?.ready);
        return li;
      }));
      this.offer($('endGame'), s, true);
      const loser = [...s.players, ...was.players].find((p) => p.title !== null);
      $('endCrown').textContent = loser && !night ? `${titleOf(loser)}: ${loser.name}` : '';
      if (this.daily && mine) this.dailyEnd(this.daily, mine);
      const b = $<HTMLButtonElement>('endReady');
      const alone = s.players.length < 2;
      b.disabled = !alone && !here && !me?.ready;
      b.textContent = alone ? t('back') : !here ? t('nextHouse', Math.round(Math.min(0.99, this.loading) * 100)) : t(this.daily ? 'dailyAgain' : me?.ready ? 'cancel' : night && s.party ? 'againParty' : party && s.party ? 'nextRound' : how === 'lose' && foe ? 'revenge' : 'rematch');
      $('endNote').textContent = waiting(t('leftAll'));
    }
  }
}
