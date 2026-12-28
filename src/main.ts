import './style.css';
import { renderSVG } from 'uqr';
import { allowSleep, buzz, closeCamera, keepAwake, openCamera, status, unlockFromTap } from './device';
import { onLook, PersonDetector, type Seen } from './detector';
import { Effects } from './fx';
import { type Box, under } from './geometry';
import { banner } from './banner';
import { announce, hush, type Line, Story, unlockVoice } from './announcer';
import { accuracy, type Clocks, clocks, outcome, renderHud, renderResults, showTask, tally, tickHud, titleOf } from './hud';
import { type HitEvent, NetError, type Player, Room, type RoomState } from './net';
import type { Hangar } from './home/hangar';
import { design, randomHouse, validHouse } from './house/layout';
import { best, DAILY_MS, type Daily, daily, invited as dailyInvite, stars, type Target } from './house/daily';
import type { Match } from './house/match';
import type { Walk } from './house/walk';
import { firstLang, type Key, lang, setLang, t } from './i18n';
import { logo } from './logo';
import { css, identify, judge, learn, settle, solid, type Tone } from './shirt';
import { GRACE_MS, type Look, Tracker } from './tracker';
import { resumeSound, setMuted, sfx, soundState, unlockSound } from './sound';
import { type Pref, prefs, setPref } from './prefs';
import { finish as earn } from './progress';
import { hint, onColours, renderLooks, renderRank, showGain } from './ranks';
import { Scanner } from './scanner';
import { isRoom, type RoomName, ROOMS } from './stations';
import { forgetRivals, record, rivalOf, rivals } from './rivals';
import { type Card, CARD_S, drawCard } from './card';
import { canEncode, Recorder } from './clips';
import type { WeaponId } from './weapons/models';
import { ARMS, type OwnWeapon, Rig, WEAPONS } from './weapons/rig';

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const screens = ['home', 'house', 'lobby', 'perms', 'game', 'error'].map((id) => $(id));
const video = $<HTMLVideoElement>('cam');
const nameInput = $<HTMLInputElement>('name');
const codeInput = $<HTMLInputElement>('code');
const lock = $('lock');
const big = $('big');

/** Added to the server's cooldown, so network jitter does not cost valid shots. */
const JITTER_MS = 60;
/** Time to enjoy the last blow before the results cover the screen. */
const ENDING_MS = 1900;
/** Rest between detections so the phone stays cooler. */
const MIN_GAP_MS = 30;
const MESSAGE_MS = 750;
const STREAK_MS = 3500;
/** The aim is 60 frames a second; below about 48 the drawing gets lighter. */
const SLOW_FRAME_S = 0.021;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const detector = new PersonDetector();
const tracker = new Tracker();
const room = new Room();
const scanner = new Scanner();
const fx = new Effects($<HTMLCanvasElement>('overlay'), video);
let rig: Rig | null = null;
const recorder = new Recorder({ video, weapon: () => rig?.canvas, effects: $<HTMLCanvasElement>('overlay'), dark: () => fx.dark });
let encodes = false;
void canEncode().then((ok) => (encodes = ok));

/** check: camera test and waiting. count: server countdown. live: shots count. over: results, camera work paused. */
let mode: 'off' | 'check' | 'count' | 'live' | 'over' = 'off';
let clock: Clocks | null = null;
/** The finished round, kept on screen even if the rival leaves. */
let result: { s: RoomState; me: Player } | null = null;
let ending = 0;
/** The weapon the player picked. The Titan role swaps it out only for the round. */
let chosen: OwnWeapon = 'pulse';
let lastScanned = '';
let lastSecond = 0;
let askedOver = 0;
let wasOut = false;
let looping = false;
let cameraAllowed = false;
/** The rival's shirt, learned before the match. Without it nothing counts as a hit. */
let rival: { id: string; shirt: Tone } | null = null;
let learning: Tone[] | null = null;
let tries = 0;
/** Whose shirt is being scanned, fixed at the tap. */
let scanning: Player | undefined;
let lockNote = '';
let state: RoomState | null = null;
let busy = false;
let detectTimer = 0;
let countTimer = 0;
let lastShot = -Infinity;
let messageUntil = 0;
let streak = 0;
let streakAt = 0;
const story = new Story();
let rate = 0;
let lastDetect = 0;
let lastFrame = 0;
let boxes: Box[] = [];
let frameAvg = 0.016;
let slowFrames = 0;
/** Increases whenever the camera session starts or stops, so late results are ignored. */
let session = 0;

const show = (id: string) => screens.forEach((s) => s.toggleAttribute('hidden', s.id !== id));
const me = () => state?.players.find((p) => p.id === room.me);
/** The other player of a duel. */
const foe = () => state?.players.find((p) => p.id !== room.me);
const player = (id: string | null) => state?.players.find((p) => p.id === id);
const hunting = () => state?.mode === 'hunt';
const cooldown = () => (me()?.cooldownMs ?? 500) + JITTER_MS;
const isEnemy = (p: Player) => !hunting() || (p.role === 'hunter') !== (me()?.role === 'hunter');

const netText = (e: unknown) => t(e instanceof NetError && ['not_found', 'full', 'playing', 'busy', 'gone'].includes(e.code) ? (e.code as Key) : 'network');

// ---------- Home and lobby ----------

const setNote = (text: string) => ($('homeNote').textContent = $('joinNote').textContent = text);

function goHome(note = '') {
  stopCamera();
  state = null;
  show('home');
  renderRivals();
  void openHangar();
  setNote(note);
}

async function enter(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  setNote(t('connecting'));
  try {
    localStorage.setItem('house-titans-name', nameInput.value.trim());
  } catch { /* storage unavailable */ }
  try {
    await action();
    history.replaceState(null, '', location.pathname + location.search);
    document.body.classList.remove('invited');
    setNote('');
    enterRoom();
  } catch (e) {
    setNote(netText(e));
  } finally {
    busy = false;
  }
}

/** The room says where it plays: in a random house, or in a real one with the camera. */
function enterRoom() {
  if (state!.house === null) return openLobby();
  document.querySelectorAll('dialog').forEach((d) => d.close());
  if (!walk || houseNo !== state!.house) void openHouse(state!.house);
  else void joinHouse();
}

const inviteUrl = () => `${location.origin}${location.pathname}#r=${state?.code}`;

function openLobby() {
  closeHangar();
  document.querySelectorAll('dialog').forEach((d) => d.close());
  show('lobby');
  $('load').textContent = '';
  $('roomCode').textContent = state!.code;
  // Asked now, because iPhone needs the permission requests to start inside the tap itself.
  navigator.permissions?.query({ name: 'camera' as PermissionName }).then((p) => (cameraAllowed ||= p.state === 'granted'), () => {});
  $('qr').innerHTML = renderSVG(inviteUrl(), { border: 0 });
  preload();
}

function preload() {
  $('load').textContent = t('loadDetect');
  detector.onPart = (part) => ($('load').textContent = `${t('loadDetect')} ${Math.round(part * 100)}%`);
  detector.load().then(
    () => ($('load').textContent = ''),
    () => ($('load').textContent = t('loadFail')),
  );
}

function renderPlayers() {
  const { players } = state!;
  const seats = Math.max(2, players.length);
  const rows = Array.from({ length: seats }, (_, i) => {
    const p = players[i];
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.dir = 'auto';
    li.append(name);
    if (!p) {
      li.className = 'empty';
      name.textContent = t('waiting');
      return li;
    }
    const tag = document.createElement('small');
    li.className = p.id === room.me ? 'me' : 'foe';
    name.textContent = p.name;
    tag.textContent = !p.online ? t('offline') : p.ready ? t('ready') : p.id === room.me ? t('thisPhone') : t('inRoom');
    if (p.ready) tag.className = 'rdy';
    else if (p.title !== null) {
      tag.className = 'title';
      tag.textContent = titleOf(p);
    }
    li.append(tag);
    return li;
  });
  $('players').replaceChildren(...rows);
  renderStations();
  renderConsent();
  $('players').classList.toggle('many', seats > 2);
  $('goal').textContent = t(hunting() ? 'goalHunt' : 'goal');
  const past = hunting() ? undefined : rivalOf(foe()?.tag);
  $('goalNote').textContent = past ? (past.last === 'lose' ? t('owe', past.name) : t('headLine', past.name, past.won, past.lost)) : t(hunting() ? 'shirts' : 'goalMore');
  $('goalNote').classList.toggle('past', !!past);
}

// ---------- Stations ----------

const STATIONS_STORE = 'house-titans-stations';

/** Saved per phone, because a house keeps its stations between evenings. */
function savedStations(): RoomName[] {
  try {
    const list = JSON.parse(localStorage.getItem(STATIONS_STORE) ?? '[]');
    return Array.isArray(list) ? list.filter(isRoom) : [];
  } catch {
    return [];
  }
}

async function setStations(list: RoomName[]) {
  $('stationNote').textContent = '';
  try {
    await room.stations(list);
    localStorage.setItem(STATIONS_STORE, JSON.stringify(list));
  } catch (e) {
    $('stationNote').textContent = netText(e);
    renderStations();
  }
}

function renderStations() {
  const list = state!.stations;
  $('openStations').textContent = list.length ? t('stationsOn', list.length) : t('stations');
  $('stationCount').replaceChildren(...[0, 2, 3, 4, 5, 6].map((n) => {
    const b = document.createElement('button');
    b.textContent = n ? String(n) : t('noStations');
    b.setAttribute('aria-pressed', String(n === list.length));
    b.addEventListener('click', () => void setStations([...list, ...ROOMS.filter((r) => !list.includes(r))].slice(0, n)));
    return b;
  }));
  $('stationRooms').replaceChildren(...list.map((name, i) => {
    const li = document.createElement('li');
    const select = document.createElement('select');
    select.setAttribute('aria-label', t('station', i + 1));
    select.append(...ROOMS.map((r) => new Option(t(r), r, false, r === name)));
    select.addEventListener('change', () => {
      const next = [...list];
      const other = next.indexOf(select.value as RoomName);
      // A room has one station: choosing a taken one swaps the two.
      if (other >= 0) next[other] = name;
      next[i] = select.value as RoomName;
      void setStations(next);
    });
    li.append(select);
    return li;
  }));
  $<HTMLAnchorElement>('printLink').href = `./stations.html?lang=${lang()}&rooms=${list.join()}`;
  $('printLink').hidden = !list.length;
}

let heard = -1;
let eventOn: 'blackout' | 'lava' | null = null;
let atStation = 0;
let scannedAt = 0;
const openBeacon = (now: number) => clock?.beacons.findIndex((b) => !b.by && now >= b.open && now < b.close) ?? -1;

/** Follows the plan the server made for this round: stations, blackout and lava. */
function watchPlan(now: number) {
  if (!clock || !state || ending) return;
  const e = clock.event && now >= clock.event.start && now < clock.event.end ? clock.event : null;
  if ((e?.kind ?? null) !== eventOn) {
    if (e) startEvent(e.kind);
    else endEvent();
  }
  const i = openBeacon(now);
  if (i >= 0 && i !== heard) {
    heard = i;
    if (!isOut()) sfx.station();
  }
  if (isOut()) return showTask('');
  const b = clock.beacons[i];
  if (e?.kind === 'lava') {
    if (me()?.grounded) showTask('ground', t('ground'), t('groundText'), e.end);
    else showTask('lava', t('lava'), t('lavaTask'), e.end);
  } else if (b) showTask(b.prize, `${t(state.stations[b.station - 1])}, ${t('station', b.station)}`, t(b.prize === 'health' ? 'taskHealth' : 'taskCharge'), b.close);
  else if (e) showTask('blackout', t('blackout'), t('blackoutTask'), e.end);
  else showTask('');
  // Between stations a slow look is enough to know which room this phone is in.
  if (state.stations.length) scanner.look(video, now, b || e?.kind === 'lava' ? 260 : 900);
}

function startEvent(kind: 'blackout' | 'lava') {
  eventOn = kind;
  $('game').classList.toggle('blackout', kind === 'blackout');
  fx.dark = kind === 'blackout';
  fx.lava = kind === 'lava';
  sfx[kind]();
  buzz(kind === 'lava' ? [120, 60, 120, 60, 240] : [240]);
  banner($('game'), t(kind), t(`${kind}Banner`), kind);
  announce(kind);
}

function endEvent() {
  if (eventOn === 'lava' && mode === 'live') {
    if (!me()?.grounded && !isOut()) {
      fx.hurt();
      sfx.hurt();
      buzz([90, 40, 140]);
      say(t('burned'), 'hurt', 1200);
    }
    // The server settles the damage on the first message after the lava.
    window.setTimeout(() => void room.sync(), 250);
  }
  eventOn = null;
  fx.dark = fx.lava = false;
  $('game').classList.remove('blackout');
}

scanner.onStation = async (n) => {
  const now = performance.now();
  if (mode !== 'live' || ending || isOut() || !clock) return;
  const b = clock.beacons[openBeacon(now)];
  const lava = eventOn === 'lava' && !me()?.grounded;
  const wanted = lava || b?.station === n;
  // Seeing a new station is always reported, so lava knows which room this player came from.
  if (wanted ? now - scannedAt < 1200 : n === atStation) return;
  atStation = n;
  scannedAt = now;
  try {
    const r = await room.scan(n);
    if (r.reason === 'same_room') return note(t('otherRoom'), false, 1100);
    if (!r.ok) return;
    sfx.claim();
    buzz([40, 40, 120]);
    say(t(r.prize === 'health' ? 'gotHealth' : r.prize === 'charge' ? 'gotCharge' : 'ground'), 'gain', 1300);
  } catch {
    if (wanted) note(t('noLink'));
    atStation = 0;
  }
};

room.onState = (s) => {
  if (s.house !== null) {
    state = s;
    match?.state(s);
    moveOn();
    return;
  }
  const before = state?.players ?? [];
  const taken = state?.beacons ?? [];
  const was = state;
  state = s;
  // A last blow stops the clock where it stood.
  if (!clock || mode !== 'live' || s.phase !== 'over') clock = clocks(s);
  renderPlayers();
  renderHud(s, me(), foe());
  arm();
  watchConsent(before);
  const titan = s.players.find((p) => p.role === 'titan');
  if (titan) fx.titanHealth = titan.health / titan.full;
  if (mode === 'off') return;
  if (s.phase === 'live') {
    if (mode === 'check' || mode === 'over' || (mode === 'live' && (s.startsIn ?? 0) > 500)) startCountdown(s.startsIn ?? 0);
  } else if (s.phase === 'over') {
    if (mode === 'live' && s.mode === 'hunt' && was?.phase === 'live') lastBlow(s);
    else if (!ending) finish();
  } else if (mode === 'over') showResults();
  else if (mode !== 'check') startCheck();
  const gone = before.find((p) => p.id !== room.me && !s.players.some((q) => q.id === p.id));
  const lost = mode === 'live' && s.phase === 'live' ? s.beacons.find((b, i) => b.by && b.by !== room.me && taken[i] && !taken[i].by) : undefined;
  if (lost) note(t('firstThere', player(lost.by)?.name ?? ''), false, 1800);
  $('reticle').classList.toggle('charged', s.phase === 'live' && !!me()?.charged);
  if (gone && mode !== 'over') say(t('leftRoom', gone.name), '', 2200);
  renderCheck();
};
/** Another house was chosen, or the round is over and the next one can be built. A last blow is watched to its end first. */
function moveOn() {
  if (state?.house && !$('house').hidden && state.house !== houseNo && !match?.watching) void openHouse(state.house);
}
room.onHit = (h) => (state?.house ? match?.hit(h) : onHit(h));
room.onLink = (ok) => {
  $('link').toggleAttribute('hidden', ok);
  $('house').classList.toggle('offline', !ok && !!state?.house);
};
room.onGone = () => {
  leaveHouse();
  goHome(t('gone'));
};

// ---------- Camera session ----------

function errorFor(e: unknown): [string, string] {
  const name = e instanceof Error ? e.name : '';
  const key: Key =
    name === 'NotAllowedError' || name === 'SecurityError' ? 'camDenied'
    : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'camNone'
    : name === 'NotReadableError' ? 'camUsed'
    : name === 'NotSupportedError' ? 'camUnsupported'
    : 'oops';
  return [t(key), t(`${key}Text`)];
}

function fail(e: unknown) {
  console.error(e);
  stopCamera();
  if (me()?.ready) void room.ready(false).catch(() => {});
  const [title, text] = errorFor(e);
  $('errTitle').textContent = title;
  $('errText').textContent = text;
  $('errCode').textContent = (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 160);
  show('error');
}

async function begin() {
  if (busy || !state) return;
  busy = true;
  $<HTMLButtonElement>('start').disabled = $<HTMLButtonElement>('allow').disabled = true;
  // Keep first: iPhone requires these requests inside the tap itself.
  const unlocked = unlockFromTap();
  unlockVoice();
  const note = $('perms').hidden ? $('load') : $('permNote');
  try {
    await unlocked;
    note.textContent = t('openCam');
    await openCamera(video);
    cameraAllowed = true;
    note.textContent = t('loadLast');
    await detector.load();
    if (!state) return stopCamera();
    show('game');
    rig?.mount($('hands'), 'hand');
    if (rig) sfx.equip(rig.id);
    startCheck();
    resize();
    void keepAwake();
    startLoops();
    if (state.phase === 'live') startCountdown(state.startsIn ?? 0);
    else if (state.phase === 'over') finish();
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
    $<HTMLButtonElement>('start').disabled = $<HTMLButtonElement>('allow').disabled = false;
    note.textContent = '';
  }
}

function stopCamera() {
  session++;
  mode = 'off';
  hush();
  forgetClip();
  clearTimeout(ending);
  ending = 0;
  result = null;
  $('role').hidden = true;
  $('results').hidden = true;
  $('game').classList.remove('out', 'safe', 'low');
  calmDown();
  clearTimeout(detectTimer);
  clearTimeout(countTimer);
  boxes = [];
  fx.clear();
  big.textContent = lock.textContent = '';
  closeCamera(video);
  allowSleep();
}

/** Starts drawing and detection. Results pause both, which saves battery. */
function startLoops() {
  void detectLoop(++session);
  if (looping) return;
  looping = true;
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}

async function detectLoop(id: number) {
  if (id !== session || document.hidden || mode === 'over') return;
  try {
    const found = await detector.detect(video, innerWidth, innerHeight);
    if (id !== session) return;
    applyBoxes(found);
  } catch (e) {
    if (id === session) fail(e);
    return;
  }
  clearTimeout(detectTimer);
  detectTimer = window.setTimeout(() => void detectLoop(id), quality < 3 ? MIN_GAP_MS : MIN_GAP_MS * 3);
}

// ---------- Who is under the crosshair ----------

const LOOKS = 4;
/** Looks a scan may take until that many are good. */
const TRIES = 14;
const LOCK_STORE = 'house-titans-lock';

interface Aim { box: Box; who: 'enemy' | 'friend' | 'other' | 'unclear'; id: string | null }

const badges = () => state!.players.flatMap((p) => (p.shirt ? [{ id: p.id, shirt: p.shirt, also: tracker.tones(p.id, p.shirt).slice(1) }] : []));

/** Every look at the camera goes through here: who is who is decided over several of them. */
function observe(seen: Seen) {
  const { look } = seen;
  const known = hunting() ? badges() : [];
  const tones = !hunting() && locked() ? tracker.tones(rival!.id, rival!.shirt) : null;
  tracker.update(seen.people, (person): Look => {
    if (!look || (!tones && !known.length)) return { id: null, other: false, tone: null };
    const box = onLook(person, seen);
    const tone = solid(look, box);
    if (!tones) {
      const seenAs = identify(look, box, known.map(({ id, shirt }) => ({ id, shirt })));
      return { ...seenAs, tone, like: seenAs.id ? null : identify(look, box, known).id };
    }
    const verdict = judge(look, box, tones[0]);
    const like = verdict !== 'rival' && judge(look, box, ...tones) === 'rival' ? rival!.id : null;
    return { id: verdict === 'rival' ? rival!.id : null, other: verdict === 'other', tone, like };
  }, seen.at);
}

/** Null when nobody is there. Several people under the crosshair must all be the same answer, or it is unclear. */
function aim(seen: Seen): Aim | null {
  const at = tracker.aim(innerWidth / 2, innerHeight / 2, seen.at, GRACE_MS);
  if (!at) return null;
  const p = player(at.id);
  // My own colour on someone else is not a player.
  if (!p || p.id === room.me) return { box: at.box, who: at.who === 'other' ? 'other' : 'unclear', id: null };
  return { box: at.box, who: !hunting() || isEnemy(p) ? 'enemy' : 'friend', id: p.id };
}

/** Puts the armour on the Titan player, wherever they are in the picture. */
function dressTitan(seen: Seen) {
  if (!fx.armor) return;
  const titan = hunting() && (mode === 'live' || mode === 'count') ? state!.players.find((p) => p.role === 'titan') : undefined;
  let box: Box | null = null;
  if (titan && titan.id !== room.me) {
    const all = tracker.find(titan.id);
    // Two people in the Titan's colour: no armour rather than a wrong one.
    if (all.length === 1) box = all[0];
  }
  fx.armor.track(box, !!box && box.y + box.h > seen.region.y + seen.region.h * 0.97);
}

/** Hunts: the next player whose shirt this phone should scan. Each phone starts with a different one. */
function toScan(): Player | undefined {
  const all = state!.players;
  const at = all.findIndex((p) => p.id === room.me);
  return [...all.slice(at + 1), ...all.slice(0, at)].find((p) => !p.shirt);
}

function setLock(shirt: Tone | null) {
  const id = foe()?.id;
  rival = shirt && id ? { id, shirt } : null;
  try {
    sessionStorage.setItem(LOCK_STORE, JSON.stringify(rival));
  } catch { /* storage unavailable */ }
}
try {
  // Survives an accidental reload. It holds a colour, never a picture.
  rival = JSON.parse(sessionStorage.getItem(LOCK_STORE) ?? 'null');
} catch { /* storage unavailable */ }

/** Collects a few looks at the shirt while the player holds the aim. */
function study(seen: Seen) {
  if (!learning) return;
  const target = under(seen.people, innerWidth / 2, innerHeight / 2);
  const p = onLook({ x: innerWidth / 2, y: innerHeight / 2, w: 0, h: 0, score: 0 }, seen);
  const look = seen.look && target.length === 1 ? learn(seen.look, onLook(target[0], seen), p.x, p.y) : null;
  if (look) learning.push(look);
  if (learning.length < LOOKS && ++tries < TRIES) return;
  const shirt = learning.length >= LOOKS ? settle(learning, LOOKS - 1) : null;
  learning = null;
  lockNote = shirt ? '' : t('lockFail');
  if (hunting()) {
    if (shirt) void share(shirt);
  } else setLock(shirt);
  if (shirt) {
    sfx.equip('rail');
    buzz([40]);
  } else sfx.miss();
  renderCheck();
}

async function share(shirt: Tone) {
  const p = scanning;
  if (!p) return;
  try {
    await room.shirt(p.id, shirt);
    lastScanned = p.id;
  } catch (e) {
    const code = e instanceof NetError ? e.code : '';
    lockNote = code.startsWith('taken:') ? t('taken', code.slice(6)) : netText(e);
    sfx.miss();
    renderCheck();
  }
}

function applyBoxes(seen: Seen) {
  boxes = seen.people;
  observe(seen);
  study(seen);
  const now = performance.now();
  rate = rate * 0.8 + (1000 / Math.max(1, now - lastDetect)) * 0.2;
  lastDetect = now;
  const at = aim(seen);
  dressTitan(seen);
  // While scanning a shirt, any person lights the crosshair.
  const choosing = mode === 'check' && (hunting() ? !!toScan() : !locked());
  // In a blackout the phone keeps what it sees to itself.
  const lit = !!at && !fx.dark && (at.who === 'enemy' || choosing || (mode === 'check' && !!at.id));
  fx.track(lit ? at.box : null);
  $('reticle').classList.toggle('on', lit);
  $('reticle').classList.toggle('no', !!at && !lit && !fx.dark);
  if (mode === 'check') $<HTMLButtonElement>('lockOn').disabled = !at || !foe() || !!learning;
  // Names the player under the crosshair, so a wrong scan is noticed before the fight.
  const named = hunting() && !choosing && !fx.dark ? player(at?.id ?? null) : undefined;
  if (now > messageUntil) {
    lock.className = '';
    lock.textContent = !named ? '' : mode === 'check' ? named.name : at!.who === 'friend' ? t('friend', named.name) : '';
  }
  renderDebug();
}

function frame(now: number) {
  if (mode === 'off' || mode === 'over') return void (looping = false);
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  watchClock(now);
  rig?.frame(now, dt, !isOut() && (mode === 'live' || mode === 'count'));
  fx.frame(dt, rig);
  if (mode === 'live') recorder.frame(now, frameAvg * 1000);
  watchSpeed(dt);
  requestAnimationFrame(frame);
}

const QUALITY_STORE = 'house-titans-quality';
/** 0 is full quality. 1 and 2 draw fewer pixels and particles, 3 also rests longer between detections. */
let quality = 0;

function setQuality(level: number) {
  quality = level;
  rig?.setQuality(level);
  fx.setQuality(level);
  document.body.classList.toggle('lite', level >= 2);
}

/** Steps down if the phone stays slow, so aiming remains smooth. */
function watchSpeed(dt: number) {
  frameAvg += (dt - frameAvg) * 0.04;
  const limit = quality === 0 ? SLOW_FRAME_S : quality === 1 ? 0.027 : 0.036;
  slowFrames = quality < 3 && frameAvg > limit ? slowFrames + 1 : 0;
  if (slowFrames < 60) return;
  slowFrames = -120;
  frameAvg = 0.016;
  setQuality(quality + 1);
  try {
    localStorage.setItem(QUALITY_STORE, String(quality));
  } catch { /* storage unavailable */ }
}

// ---------- Match flow ----------

const locked = () => !!rival && rival.id === foe()?.id;
const isOut = () => mode === 'live' && !!clock && performance.now() < clock.out[room.me];

/** Follows the server clock: warnings, coming back, and asking for the result when time is up. */
function watchClock(now: number) {
  if (!clock || !state) return;
  const left = tickHud(clock, state, mode === 'live', me(), foe());
  if (mode !== 'live') return;
  watchPlan(now);
  if (wasOut && !isOut()) {
    sfx.back();
    buzz([60]);
  }
  wasOut = isOut();
  if (left !== lastSecond) {
    if (left === 60 && lastSecond === 61) {
      say(t('lastMinute'), '', 1500);
      announce('lastMinute');
      sfx.beep();
    }
    if (left <= 10 && left > 0) sfx.beep();
    lastSecond = left;
  }
  if (left === 0 && !ending && now - askedOver > 700) {
    askedOver = now;
    void room.sync();
  }
}

/** A hunt decided by a hit: let the moment play before the results. */
function lastBlow(s: RoomState) {
  if (ending) return;
  ending = window.setTimeout(finish, ENDING_MS);
  const fell = s.side === 'hunters';
  announce(fell ? 'titanDown' : 'titanRules', 250);
  recorder.mark(9);
  sideSaid = true;
  if (fell) {
    fx.eliminate();
    sfx.shieldBreak();
  }
  sfx.eliminate();
  buzz([60, 40, 260]);
  banner($('game'), t(fell ? 'titanDown' : 'allFell'), '');
}

/** Removes every trace of stations and events. */
function calmDown() {
  eventOn = null;
  fx.dark = fx.lava = false;
  $('game').classList.remove('blackout');
  showTask('');
}

/** The server declared the round over. */
function finish() {
  clearTimeout(ending);
  ending = 0;
  calmDown();
  const m = me();
  if (m) result = { s: state!, me: m };
  const them = foe();
  if (m && them && !hunting()) record(`${m.id}/${state!.round}`, them.tag, them.name, outcome(state!, m));
  if (mode !== 'over') {
    void recorder.finish().then(renderClipButton);
    mode = 'over';
    clearTimeout(countTimer);
    fx.clear();
    big.textContent = lock.textContent = '';
    $('game').querySelector('.banner')?.remove();
    $('role').hidden = true;
    if (m) {
      const how = outcome(state!, m);
      showGain($('gain'), earn(`${m.id}/${state!.round}`, { won: how === 'win', elims: m.elims, hits: m.hits, points: m.elims * 100 + (m.hits * m.damage) / 2, hunt: hunting(), friends: true }), true);
      sfx.over(how);
      const verdict: Line = how === 'win' ? 'victory' : how === 'lose' ? 'defeat' : 'draw';
      announce(hunting() && !sideSaid ? (state!.side === 'hunters' ? 'titanDown' : 'titanRules') : verdict, 700);
    }
    buzz([80, 60, 160]);
  }
  showResults();
}

function showResults() {
  if (!result) return startCheck();
  $('results').hidden = false;
  $('check').hidden = true;
  $('game').classList.remove('out', 'safe', 'low');
  renderResults(result.s, result.me, state!);
  renderClipButton();
}

function startCheck() {
  const paused = mode === 'over';
  mode = 'check';
  calmDown();
  clearTimeout(ending);
  ending = 0;
  $('role').hidden = true;
  $('results').hidden = true;
  if (paused) startLoops();
  clearTimeout(countTimer);
  big.textContent = '';
  streak = 0;
  renderCheck();
}

function renderCheck() {
  $('check').toggleAttribute('hidden', mode !== 'check');
  if (mode !== 'check') return;
  const mine = !!me()?.ready;
  const hunt = hunting();
  const target = hunt ? toScan() : foe();
  const done = hunt ? !target && !!me()?.shirt : locked();
  const name = target?.name ?? '';
  const chipOf = (e: HTMLElement, shirt: Tone | null) => (e.style.background = shirt ? css(shirt) : '');
  $('lockOn').hidden = done || (hunt && !target);
  $('ready').hidden = !done;
  $('ready').textContent = t(mine ? 'notReady' : 'imReady');
  $('chip').hidden = hunt || !done;
  $('roster').hidden = !hunt;
  if (!hunt) {
    if (done) chipOf($('chip'), rival!.shirt);
    $('checkTitle').textContent = !target ? t('waitJoin') : mine ? t('waitFor', name) : done ? t('lockedOn', name) : t('lockTitle', name);
    $('checkText').textContent = !target ? '' : mine ? t('bothReady') : done ? t('aimFriend', name) : learning ? t('lockHold') : lockNote || t('lockText', name);
    $('lockOn').textContent = t('lockBtn');
    $('relock').textContent = t('relock');
    $('relock').hidden = !done || mine;
    return;
  }
  const { players } = state!;
  $('roster').replaceChildren(...players.map((p) => {
    const li = document.createElement('li');
    const chip = document.createElement('i');
    chipOf(chip, p.shirt);
    const label = document.createElement('span');
    label.textContent = p.name;
    li.append(chip, label);
    li.className = `${p.shirt ? 'known' : ''} ${p.ready ? 'rdy' : ''}`;
    return li;
  }));
  // Whoever stands before me in the list scans my shirt.
  const at = players.findIndex((p) => p.id === room.me);
  const scanner = players[(at + players.length - 1) % players.length]?.name ?? '';
  const ready = players.filter((p) => p.ready).length;
  $('checkTitle').textContent = target ? t('scanTitle', name) : !done ? t('scanWait') : mine ? t('readyCount', ready, players.length) : t('scanDone');
  $('checkText').textContent = learning ? t('lockHold') : lockNote || (target ? t('scanText', name) : !done ? t('scanWaitText', scanner) : mine ? t('huntReady') : t('scanDoneText'));
  $('lockOn').textContent = t('scanBtn', name);
  const redo = player(lastScanned);
  $('relock').textContent = redo ? t('rescan', redo.name) : '';
  $('relock').hidden = !redo?.shirt || mine;
}

/** The Titan gets its own cannon for the round; everyone else keeps the weapon they picked. */
function arm() {
  if (!rig) return;
  rig.cooldownMs = cooldown();
  const want = state?.phase === 'live' && me()?.role === 'titan' ? 'siege' : chosen;
  if (rig.target === want) return;
  rig.select(want, performance.now());
  if (mode !== 'off') sfx.equip(want);
}

function announceRole() {
  const m = me();
  const titan = state?.players.find((p) => p.role === 'titan');
  $('role').hidden = !hunting() || !titan || !m;
  if (!titan || !m) return;
  const mine = titan === m;
  $('role').className = mine ? 'titan' : '';
  $('roleTitle').textContent = mine ? t('beTitan') : t('beHunter', titan.name);
  $('roleText').textContent = t(mine ? 'beTitanText' : 'beHunterText');
  sfx.giant();
  if (mine) buzz([200, 80, 200]);
  // Built during the countdown, when a short pause does no harm. The game works without it.
  if (!mine && !fx.armor) void import('./armor').then(({ Armor }) => (fx.armor ??= new Armor())).catch((e) => console.warn('Armour unavailable', e));
}

function startCountdown(ms: number) {
  const paused = mode === 'over';
  mode = 'count';
  clearTimeout(countTimer);
  clearTimeout(ending);
  ending = 0;
  $('results').hidden = true;
  result = null;
  if (ms > 0) announceRole();
  calmDown();
  hush();
  forgetClip();
  $<HTMLDialogElement>('clipSheet').close();
  story.reset();
  sideSaid = false;
  streak = lastSecond = atStation = 0;
  heard = -1;
  wasOut = false;
  if (paused) startLoops();
  renderCheck();
  const end = performance.now() + ms;
  const tick = () => {
    const left = Math.ceil((end - performance.now()) / 1000);
    if (left <= 0) {
      mode = 'live';
      if (clipsOn() && encodes) recorder.start();
      $('role').hidden = true;
      if (ms > 0) {
        sfx.go();
        buzz([120]);
        announce(hunting() ? 'hunt' : (state?.round ?? 0) % 2 ? 'start' : 'start2', 350);
      }
      return say(t('go'), '', 800);
    }
    say(String(left), '', 1000);
    sfx.beep();
    countTimer = window.setTimeout(tick, Math.max(30, end - performance.now() - (left - 1) * 1000));
  };
  tick();
}

function say(text: string, cls: string, ms: number) {
  big.textContent = text;
  big.className = cls || (/^\d+$/.test(text) ? '' : 'hurt');
  big.getAnimations().forEach((a) => a.cancel());
  big.animate(
    [{ opacity: 0, transform: 'scale(1.7)' }, { opacity: 1, transform: 'scale(1)', offset: 0.18 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }],
    { duration: ms, easing: 'ease-out', fill: 'forwards' },
  );
}

function note(text: string, hit = false, ms = MESSAGE_MS) {
  lock.className = hit ? 'hit' : '';
  lock.textContent = text;
  messageUntil = performance.now() + ms;
  if (hit && !prefs.lessShake) lock.animate([{ transform: 'scale(1.6)' }, { transform: 'scale(1)' }], { duration: 160, easing: 'ease-out' });
}

async function shoot() {
  const now = performance.now();
  if (mode !== 'live' || ending || isOut() || now - lastShot < cooldown()) return;
  lastShot = now;
  const id = session;
  // Read now: a station scanned while the shot is on its way must not change it.
  const { damage } = me()!;
  // The frame is captured at the tap, so the shot is judged on what was under the crosshair then.
  const seen = detector.detect(video, innerWidth, innerHeight);
  rig?.fire(now);
  const kind = rig?.id ?? 'pulse';
  sfx.fire(kind);
  fx.fire(kind, rig?.muzzle() ?? { x: innerWidth * 0.75, y: innerHeight });
  if (!prefs.lessShake) $('stage').animate([{ transform: 'none' }, { transform: 'translateY(5px) scale(1.012)' }, { transform: 'none' }], 110);
  let at: ReturnType<typeof aim>;
  try {
    // Effects never delay this: the hit is decided and sent as soon as detection answers.
    const look = await seen;
    observe(look);
    at = aim(look);
  } catch (e) {
    if (id === session) fail(e);
    return;
  }
  if (id !== session) return;
  const target = at?.who === 'enemy' ? at.box : null;
  const targetId = target ? at!.id : null;
  const them = player(targetId);
  // A shielded or absent enemy gives no hit feedback; the server has the final word.
  const guard = clock && them && now < clock.out[them.id] ? 'targetOut' : clock && them && now < clock.safe[them.id] ? 'targetSafe' : null;
  if (target && guard) {
    fx.miss();
    sfx.miss();
    note(t(guard, them!.name));
  } else if (target) {
    streak = now - streakAt < STREAK_MS ? streak + 1 : 1;
    streakAt = now;
    fx.impact(target, damage, kind);
    if (them?.role === 'titan') fx.armor?.hit();
    sfx.impact(streak, kind);
    buzz([25, 30, 55]);
    note(streak > 1 ? t('streak', streak) : t('hit'), true);
  } else {
    streak = 0;
    fx.miss();
    sfx.miss();
    note(!at ? t('miss') : at.who === 'friend' ? t('friend', player(at.id)?.name ?? '') : t(!hunting() && !locked() ? 'noLock' : at.who === 'other' ? (hunting() ? 'stranger' : 'other') : 'unclear'));
  }
  try {
    const r = await room.shoot(targetId);
    if (id !== session) return;
    if (r.out && r.state?.phase === 'live') {
      const name = them?.name ?? '';
      const turned = them?.role === 'hunter';
      fx.eliminate();
      sfx.eliminate();
      buzz([60, 40, 200]);
      banner($('game'), t(turned ? 'fell' : 'elim'), t(turned ? 'fellText' : 'elimText', name));
    } else if (targetId && !guard && !r.ok) note(t('notCounted'));
  } catch (e) {
    if (id !== session) return;
    if (target) note(t('noLink'));
    if ((e as NetError).code === 'gone') void room.sync();
  }
}

/** Whether the winning side was already announced at the last blow. */
let sideSaid = false;

function call(h: HitEvent) {
  recorder.mark(h.by === room.me ? (story.nemesis === h.target ? 7 : 5) + Math.min(story.spree, 2) * 1.5 : h.target === room.me ? 3 : 1);
  const line = story.tell(h, room.me);
  if (line) announce(line, 450);
}

function onHit(h: HitEvent) {
  if (mode !== 'live') return;
  if (h.out && h.state.phase === 'live') call(h);
  else if (h.by === room.me) recorder.mark(2);
  if (h.target !== room.me) {
    // Everyone hears about a fallen hunter; the shooter already has a banner.
    if (h.out && h.was === 'hunter' && h.by !== room.me && h.state.phase === 'live') {
      banner($('game'), t('fell'), t('fellText', player(h.target)?.name ?? ''));
      sfx.giant();
    }
    return;
  }
  streak = 0;
  fx.hurt();
  sfx.hurt();
  buzz([90, 40, 140]);
  if (!h.out) say(t('hurt'), 'hurt', 650);
  else sfx.shieldBreak();
  if (prefs.lessShake) return;
  const jolt = [[-14, 8], [12, -9], [-9, -6], [6, 5], [-3, 2], [0, 0]].map(([x, y], i) => ({
    transform: `translate(${x}px,${y}px) rotate(${x / 9}deg) scale(1.05)`,
    filter: i < 3 ? 'contrast(1.35) saturate(1.5) sepia(.35) brightness(1.15)' : 'none',
  }));
  $('stage').animate([...jolt, { transform: 'none', filter: 'none' }], { duration: 380, easing: 'ease-out' });
}

function renderDebug() {
  const debug = $('debug');
  if (debug.hidden) return;
  const top = boxes.reduce((m, b) => Math.max(m, b.score), 0);
  const rows: [string, string][] = [
    ['people', `${boxes.length}${top ? ` (${Math.round(top * 100)}%)` : ''}`],
    ['detect', `${Math.round(detector.lastMs)} ms`],
    ['rate', `${rate.toFixed(1)} /s`],
    ['engine', detector.engineName],
    ['camera', `${video.videoWidth}x${video.videoHeight}`],
    ['motion', status.motion],
    ['sound', soundState()],
    ['awake', status.wake],
    ['vibrate', status.vibrate],
    ['clip', recorder.on ? `${recorder.stats.fps.toFixed(0)} /s, ${recorder.stats.cost.toFixed(1)} ms` : recorder.tooSlow ? 'too slow' : 'off'],
    ['frame', `${Math.round(frameAvg * 1000)} ms, q${quality}`],
  ];
  debug.replaceChildren(
    ...rows.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = k;
      dd.textContent = v;
      return [dt, dd];
    }),
  );
}

function resize() {
  fx.resize(innerWidth, innerHeight);
  if (rig) {
    const box = rig.canvas.parentElement;
    if (box?.clientWidth) rig.resize(box.clientWidth, box.clientHeight);
  }
}

// ---------- Weapons (with the camera cosmetic: identical stats) ----------

const ICONS: Record<WeaponId, string> = {
  pulse: 'M4 12h12l3-4h26l3 5v7H34l-3 0-2 11h-8l2-11h-7l-3-4H4z',
  plasma: 'M3 8l7 3h9V7h11v3h5V6h15v16H38l-2 9h-8l1-9H19v-4h-9l-7 3 4-7z',
  siege: 'M2 8l8-4h18l4 4h6V5h12v16H38v-3h-6l-4 4H16l-3 8H6l2-9-6-3z',
  rail: 'M2 9h26l4 2h18v9H40l-2 10h-6l1-10h-7l-4-3H2l20-4zM32 4h12v5H32z',
};

try {
  rig = new Rig(cooldown());
  rig.onReady = () => mode === 'live' && sfx.ready(rig!.id);
  rig.onOverheat = () => sfx.overheat();
} catch (e) {
  console.warn('3D weapons unavailable', e);
  document.body.classList.add('nogun');
}

function nameWeapon(id: OwnWeapon) {
  $('weaponTitle').textContent = t(id);
  $('weaponLine').textContent = t(`${id}Line`);
  const { damage, cooldownMs } = ARMS[id];
  $('weaponSheet').querySelector('.fine')!.textContent = $('house').hidden ? t('weaponHint') : t('armHits', Math.ceil(100 / damage), cooldownMs / 1000);
}

function pick(id: OwnWeapon) {
  if (!rig || !WEAPONS.includes(id)) return;
  chosen = id;
  rig.select(id, performance.now());
  if (mode !== 'off' || $<HTMLDialogElement>('weaponSheet').open) sfx.equip(id);
  document.querySelectorAll<HTMLButtonElement>('#picker button').forEach((b) => b.setAttribute('aria-pressed', String(b.value === id)));
  $('swap').innerHTML = `<svg viewBox="0 0 52 34"><path d="${ICONS[id]}"/></svg>`;
  nameWeapon(id);
  match?.arm();
  for (const e of ['weapon', 'lobbyWeapon', 'partyWeapon', 'endWeapon']) $(e).querySelector('path')!.setAttribute('d', ICONS[id]);
  try {
    localStorage.setItem('house-titans-weapon', id);
  } catch { /* storage unavailable */ }
}

// ---------- Home scene and sheets ----------

let hangar: Hangar | null = null;
let hangarJob = 0;
let introSeen = false;

/** The scene owns its own canvas and is thrown away before the camera opens, so the match gets the whole GPU. */
async function openHangar() {
  if (hangar) return;
  const job = ++hangarJob;
  try {
    const [{ Hangar }] = await Promise.all([import('./home/hangar'), document.fonts.load('900 40px Titan', '07')]);
    if (job !== hangarJob || $('home').hidden) return;
    const canvas = document.createElement('canvas');
    $('scene').replaceChildren(canvas);
    hangar = new Hangar(canvas);
    const intro = !introSeen && !calm.matches && !document.body.classList.contains('invited');
    introSeen = true;
    $('home').classList.toggle('intro', intro);
    $('skip').hidden = !intro;
    hangar.play(intro);
    if (intro) window.setTimeout(endIntro, 3300);
  } catch (e) {
    console.warn('Home scene unavailable', e);
  } finally {
    $('boot').classList.add('done');
  }
}
function endIntro() {
  $('home').classList.remove('intro');
  $('skip').hidden = true;
}
function closeHangar() {
  hangarJob++;
  hangar?.dispose();
  hangar = null;
  $('scene').replaceChildren();
}

// ---------- The house of characters ----------

let walk: Walk | null = null;
let houseJob = 0;
/** The house on show. Its number says everything about it, so a link shows friends the same one. */
let houseNo = 0;
/** The player asked for the computer, and the house is still on its way. */
let wantSolo: 'solo' | 'daily' | 'friends' | false = false;
let dailyTarget: Target | null = null;
/** The fight in the house, once the friends' code was loaded. */
let match: Match | null = null;

/** Puts the friends of the room into the house on show. */
async function joinHouse(challenge: Daily | null = null) {
  const job = houseJob;
  if (!match) {
    const { Match } = await import('./house/match');
    match ??= new Match(room);
    match.weapon = () => chosen;
    match.onWatched = moveOn;
    if ('__house' in window) Object.assign(window, { __match: match });
  }
  if (job !== houseJob || !walk?.body || !state?.house) return;
  unlockVoice();
  void keepAwake();
  [match.daily, match.target] = [challenge, challenge && dailyTarget];
  match.state(state);
  match.enter(walk, quality >= 2);
}

/** Forgets the fight; the house itself is closed apart. */
function leaveHouse() {
  match?.leave();
  allowSleep();
  houseJob++;
  walk?.dispose();
  walk = null;
  houseNo = 0;
}

async function openHouse(no = randomHouse(houseNo)) {
  const job = ++houseJob;
  houseNo = no;
  match?.empty();
  walk?.dispose();
  walk = null;
  closeHangar();
  show('house');
  $('boot').classList.add('done');
  unlockSound();
  if (!state) sfx.launch();
  // The installed app is upright only; the house may also be played sideways.
  (screen.orientation as ScreenOrientation & { lock?(o: string): Promise<void> })?.lock?.('any').catch(() => {});
  const say = (text: string) => ($('houseLoad').textContent = text);
  $('house').className = 'screen loading';
  $('houseRetry').hidden = true;
  say(t('houseLoad', 0));
  $('houseShare').textContent = t('houseShare', no);
  $('houseShare').hidden = !!state;
  $('house').dataset.phase ??= 'alone';
  try {
    const { Walk } = await import('./house/walk');
    if (job !== houseJob) return;
    walk = new Walk($('house'), $('stick'), (rig?.target ?? 'pulse') as OwnWeapon, no, quality >= 2);
    walk.onLoad = (part) => {
      say(t('houseLoad', Math.round(part * 100)));
      if (state) match?.progress(Math.min(0.99, part));
    };
    walk.onLost = () => {
      const again = () => {
        if (job !== houseJob) return;
        if (document.hidden) return void document.addEventListener('visibilitychange', again, { once: true });
        void openHouse(state?.house ?? no);
      };
      again();
    };
    walk.onFirst = () => $('house').classList.add('moved');
    if ('__house' in window) Object.assign(window, { __walk: walk, __design: design }); // For tests
    await walk.load();
    if (job !== houseJob) return;
    $('house').classList.remove('loading');
    say('');
    if (state?.house) {
      if (state.house !== no) return void openHouse(state.house);
      await joinHouse();
    } else if (wantSolo) {
      const kind = wantSolo;
      wantSolo = false;
      if (kind === 'friends') $('housePlay').click();
      else await playSolo(kind);
    }
  } catch (e) {
    if (job !== houseJob) return;
    console.warn('House unavailable', e);
    walk?.dispose();
    walk = null;
    say(t('houseFail'));
    $('houseRetry').hidden = false;
  }
}
function closeHouse() {
  wantSolo = false;
  if (state) room.leave();
  state = null;
  leaveHouse();
  screen.orientation?.unlock?.();
  show('home');
  renderRivals();
  void openHangar();
}
$('openHouse').addEventListener('click', () => {
  if (busy) return;
  wantSolo = 'friends';
  void openHouse();
});
$('openSolo').addEventListener('click', () => {
  if (busy) return;
  wantSolo = 'solo';
  void openHouse();
});
function playDaily() {
  if (busy || state) return;
  wantSolo = 'daily';
  void openHouse(daily().no);
}
$('openDaily').addEventListener('click', () => {
  dailyTarget = null;
  playDaily();
});
$('houseSolo').addEventListener('click', () => void playSolo('solo'));
/** Rounds against the computer run on this phone alone. */
async function playSolo(kind: 'solo' | 'daily') {
  if (busy || state || !walk) return;
  busy = true;
  try {
    const { Referee } = await import('./house/referee');
    const challenge = kind === 'daily' ? daily() : null;
    // Midnight passed while the house was loading.
    if (challenge && challenge.no !== houseNo) return void setTimeout(playDaily);
    await room.create(playerName(), houseNo, challenge ? new Referee(undefined, undefined, { seed: challenge.seed, roundMs: DAILY_MS }) : new Referee());
    $('houseShare').hidden = true;
    await joinHouse(challenge);
    await match?.solo();
  } catch (e) {
    console.warn('No round against the computer', e);
    $('houseNote').textContent = netText(e);
    setTimeout(() => ($('houseNote').textContent = ''), 2500);
  } finally {
    busy = false;
  }
}
$('houseRetry').addEventListener('click', () => void openHouse(houseNo));
$('houseNext').addEventListener('click', () => {
  if (!state) return void openHouse();
  void room.house(randomHouse(houseNo)).catch(() => {});
});
$('housePlay').addEventListener('click', async () => {
  if (busy || state || !walk) return;
  busy = true;
  $<HTMLButtonElement>('housePlay').disabled = true;
  try {
    await room.create(playerName(), houseNo);
    $('houseShare').hidden = true;
    await joinHouse();
  } catch (e) {
    $('houseNote').textContent = netText(e);
    setTimeout(() => ($('houseNote').textContent = ''), 2500);
  } finally {
    busy = false;
    $<HTMLButtonElement>('housePlay').disabled = false;
  }
});
$('endLeave').addEventListener('click', closeHouse);
$('houseShare').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}#h=${houseNo}`;
  try {
    if (navigator.share) return await navigator.share({ title: 'House Titans', text: t('houseText', houseNo), url });
    await navigator.clipboard.writeText(url);
    $('houseShare').textContent = t('copied');
    setTimeout(() => ($('houseShare').textContent = t('houseShare', houseNo)), 1800);
  } catch { /* the player closed the share sheet */ }
});
$('houseExit').addEventListener('click', closeHouse);
window.setInterval(() => ($('houseStats').textContent = prefs.stats && walk ? `${walk.stats}\n${match?.stats ?? ''}` : ''), 500);

let armoryLoop = 0;
function spinArmory() {
  cancelAnimationFrame(armoryLoop);
  let last = performance.now();
  const spin = (now: number) => {
    if (!$<HTMLDialogElement>('weaponSheet').open) return;
    rig!.frame(now, Math.min(0.05, (now - last) / 1000), true);
    last = now;
    armoryLoop = requestAnimationFrame(spin);
  };
  armoryLoop = requestAnimationFrame(spin);
}

// ---------- Rivalries ----------

function renderRivals() {
  renderRank();
  const top = best();
  $('dailyBest').textContent = top ? `${'★'.repeat(stars(top.points))} ${top.points}`.trim() : '';
  const all = rivals();
  $('rivalName').textContent = all[0]?.name ?? t('rival');
  $('rivalScore').replaceChildren(...(all[0] ? tally(all[0].won, all[0].lost) : [t('noRival')]));
  $('openRivals').setAttribute('aria-label', all[0] ? t('headLine', all[0].name, all[0].won, all[0].lost) : t('rivals'));
  $('rivalText').textContent = t(all.length ? 'rivalsText' : 'rivalsNone');
  $('rivalList').replaceChildren(...all.map((r) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    const score = document.createElement('span');
    name.textContent = r.name;
    score.append(...tally(r.won, r.lost));
    score.setAttribute('role', 'img');
    score.setAttribute('aria-label', t('wonLost', r.won, r.lost));
    li.append(name, score);
    return li;
  }));
  $('forget').hidden = !all.length;
  $('forget').textContent = t('forget');
  delete $('forget').dataset.sure;
}
onColours(() => {
  rig?.dress();
  walk?.dress();
  match?.dress();
});
$('openRank').addEventListener('click', () => {
  renderRank();
  openSheet('rankSheet');
});
$('openLooks').addEventListener('click', () => {
  $<HTMLDialogElement>('rankSheet').close();
  openSheet('weaponSheet');
});
$('openRivals').addEventListener('click', () => {
  renderRivals();
  openSheet('rivalSheet');
});
$('forget').addEventListener('click', () => {
  if ($('forget').dataset.sure) {
    forgetRivals();
    return renderRivals();
  }
  $('forget').dataset.sure = '1';
  $('forget').textContent = t('forgetSure');
});

// ---------- Clips ----------

/** Only with everyone's consent, and never alone in the room. */
const clipsOn = () => !!state && state.players.length > 1 && state.players.every((p) => p.clips);
/** The video being shown, and whether it came from the camera. */
let movie: { blob: Blob; name: string } | null = null;
let movieUrl = '';
let movieJob = 0;
let cardLoop = 0;

function renderConsent() {
  const { players } = state!;
  const yes = players.filter((p) => p.clips).length;
  const mine = !!me()?.clips;
  $('openClips').textContent = clipsOn() ? t('clipsOn') : yes ? t('clipsCount', yes, Math.max(2, players.length)) : t('clips');
  $('openClips').classList.toggle('asks', yes > 0 && !mine);
  $('consentNote').textContent = !encodes ? t('clipsNever') : clipsOn() ? t('clipsAll') : players.length < 2 ? t('clipsAlone')
    : t('clipsWait', yes, players.length, players.filter((p) => !p.clips).map((p) => p.name).join(', '));
  $('consent').textContent = t(mine ? 'clipsNo' : 'clipsYes');
  $('consent').className = mine ? 'second' : 'plate';
  // Shown even if this phone cannot record: the others may be recording.
  $('rec').hidden = !clipsOn() || state!.phase !== 'live';
}

/** Anyone who takes back their consent stops the recording and deletes every clip not yet saved. */
function watchConsent(before: Player[]) {
  const no = state!.players.find((p) => !p.clips && before.some((q) => q.id === p.id && q.clips));
  if (no) {
    const had = recorder.on || !!recorder.best;
    forgetClip();
    $<HTMLDialogElement>('clipSheet').close();
    if (mode === 'live' || had) note(no.id === room.me ? t('recStopped') : t('recStoppedBy', no.name), false, 2200);
  } else if (recorder.on && !clipsOn()) forgetClip();
}

function forgetMovie() {
  movieJob++;
  cancelAnimationFrame(cardLoop);
  movie = null;
  $<HTMLVideoElement>('clip').removeAttribute('src');
  if (movieUrl) URL.revokeObjectURL(movieUrl);
  movieUrl = '';
}

function forgetClip() {
  recorder.drop();
  forgetMovie();
  renderClipButton();
}

function renderClipButton() {
  $('showClip').textContent = t(recorder.best ? 'myClip' : 'cardBtn');
  $('showClip').classList.toggle('hot', !!recorder.best);
}

function resultCard(): Card {
  const { s, me: m } = result!;
  const how = outcome(s, m);
  const them = s.players.find((p) => p.id !== m.id);
  const titled = [...state!.players, ...s.players].find((p) => p.title !== null && s.players.some((q) => q.id === p.id));
  const duel = s.mode === 'duel' && !!them;
  return {
    how, verdict: t(how), names: duel ? [m.name, them.name] : null,
    big: duel ? `${them.elims}:${m.elims}` : $('final').textContent!,
    line: duel ? t('vsLine', m.hits, accuracy(m)) : t('huntLine', s.players.length),
    title: titled ? titleOf(titled) : '', titleWho: titled ? t('titleFor', titled.name) : '',
  };
}

async function openClip() {
  if (!result) return;
  forgetMovie();
  const job = movieJob;
  const footage = recorder.best;
  const player = $<HTMLVideoElement>('clip');
  const canvas = $<HTMLCanvasElement>('card');
  const card = resultCard();
  player.hidden = !footage;
  canvas.hidden = !!footage;
  $('dropClip').hidden = !footage;
  $('clipTitle').textContent = t(footage ? 'clipHead' : 'cardHead');
  const ios = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document;
  $('clipFine').textContent = `${t(footage ? 'clipFine' : recorder.tooSlow ? 'cardSlow' : 'cardFine')}${ios ? ` ${t('iosSave')}` : ''}`;
  const busy = (on: boolean) => ['shareClip', 'saveClip'].forEach((id) => ($<HTMLButtonElement>(id).disabled = on));
  busy(true);
  $('clipNote').textContent = t('making');
  if (!$<HTMLDialogElement>('clipSheet').open) openSheet('clipSheet');
  if (!footage) {
    const g = canvas.getContext('2d')!;
    const began = performance.now();
    const play = (now: number) => {
      if (job !== movieJob || !$<HTMLDialogElement>('clipSheet').open) return;
      drawCard(g, Math.max(0, (now - began) / 1000) % (CARD_S + 1), card);
      cardLoop = requestAnimationFrame(play);
    };
    cardLoop = requestAnimationFrame(play);
  }
  try {
    let blob: Blob;
    let kind = 'mp4';
    if (encodes) {
      const { clipMovie, cardMovie } = await import('./movie');
      blob = await (footage ? clipMovie(footage) : cardMovie(card));
    } else {
      const still = document.createElement('canvas');
      still.width = canvas.width;
      still.height = canvas.height;
      drawCard(still.getContext('2d')!, CARD_S, card);
      blob = await new Promise<Blob>((ok, no) => still.toBlob((b) => (b ? ok(b) : no(new Error('No picture'))), 'image/png'));
      kind = 'png';
    }
    if (job !== movieJob) return;
    movie = { blob, name: `house-titans.${kind}` };
    movieUrl = URL.createObjectURL(blob);
    if (footage) {
      player.src = movieUrl;
      // If the phone refuses to start it with sound, the play button is there.
      void player.play().catch(() => {});
    }
    busy(false);
    $('clipNote').textContent = '';
  } catch (e) {
    console.warn('No movie', e);
    if (job === movieJob) $('clipNote').textContent = t('makeFail');
  }
}

$('showClip').addEventListener('click', () => void openClip());
$('clipSheet').addEventListener('close', () => $<HTMLVideoElement>('clip').pause());
$('dropClip').addEventListener('click', () => {
  forgetClip();
  $<HTMLDialogElement>('clipSheet').close();
});
function saveMovie() {
  const a = document.createElement('a');
  a.href = movieUrl;
  a.download = movie!.name;
  a.click();
  $('clipNote').textContent = t('saved');
}
$('saveClip').addEventListener('click', () => movie && saveMovie());
$('shareClip').addEventListener('click', async () => {
  if (!movie) return;
  const files = [new File([movie.blob], movie.name, { type: movie.blob.type })];
  if (!navigator.canShare?.({ files })) return saveMovie();
  try {
    await navigator.share({ files });
  } catch { /* the player closed the share sheet */ }
});
$('openClips').addEventListener('click', () => {
  renderConsent();
  openSheet('consentSheet');
});
const setClips = async (on: boolean) => {
  // Stops here at once; the server then stops the others.
  if (!on) forgetClip();
  try {
    await room.clips(on);
  } catch (e) {
    $('consentNote').textContent = netText(e);
    if (mode === 'live') note(t('noLink'));
  }
};
$('consent').addEventListener('click', () => void setClips(!me()?.clips));
$('rec').addEventListener('click', () => void setClips(false));

function openSheet(id: 'consentSheet' | 'clipSheet' | 'rivalSheet' | 'rankSheet' | 'joinSheet' | 'stationSheet' | 'weaponSheet' | 'settingsSheet' | 'installSheet') {
  sfx.slide();
  setNote('');
  $<HTMLDialogElement>(id).showModal();
  if (id === 'joinSheet') {
    joinName.value = nameInput.value;
    return codeInput.focus();
  }
  if (id !== 'weaponSheet') return;
  hangar?.pause();
  walk?.pause();
  nameWeapon(chosen);
  hint();
  renderLooks();
  rig?.mount($('armory'), 'inspect');
  resize();
  spinArmory();
}
document.querySelectorAll<HTMLDialogElement>('dialog').forEach((d) => {
  d.addEventListener('close', () => {
    if (!$('home').hidden && d.id === 'weaponSheet') hangar?.play(false);
    if (d.id === 'weaponSheet') walk?.play();
  });
  // A tap on the darkened area closes the sheet.
  d.addEventListener('click', (e) => (e.target === d || (e.target as Element).classList.contains('shut')) && d.close());
});
// The same name, editable on the home screen and in the join sheet.
const joinName = $<HTMLInputElement>('joinName');
joinName.addEventListener('input', () => (nameInput.value = joinName.value));
$('openJoin').addEventListener('click', () => openSheet('joinSheet'));
for (const id of ['weapon', 'lobbyWeapon', 'partyWeapon', 'endWeapon']) $(id).addEventListener('click', () => openSheet('weaponSheet'));
$('openStations').addEventListener('click', () => {
  $('stationNote').textContent = '';
  openSheet('stationSheet');
});
$('take').addEventListener('click', () => $<HTMLDialogElement>('weaponSheet').close());
$('skip').addEventListener('click', () => {
  hangar?.skip();
  endIntro();
});
$('scene').addEventListener('click', () => {
  // iPhone allows tilt only after a tap that asks for it.
  void unlockFromTap();
  if (!hangar?.awake) return;
  hangar.poke();
  sfx.giant();
  buzz([40]);
});

// ---------- Settings ----------

function applyPrefs() {
  setMuted(!prefs.sound);
  $('debug').hidden = !prefs.stats;
  document.body.classList.toggle('calm', prefs.lessShake);
}
document.querySelectorAll<HTMLInputElement>('[data-pref]').forEach((box) => {
  const key = box.dataset.pref as Pref;
  box.checked = prefs[key];
  if (key === 'vibrate' && !('vibrate' in navigator)) box.closest('label')!.hidden = true;
  box.addEventListener('change', () => {
    setPref(key, box.checked);
    if ((key === 'announcer' || key === 'captions') && !box.checked) hush();
    applyPrefs();
    sfx.tap();
    if (key === 'vibrate') buzz([40]);
  });
});
document.querySelectorAll('.openSettings').forEach((b) => b.addEventListener('click', () => {
  $('quit').hidden = !state;
  openSheet('settingsSheet');
}));
$('quit').addEventListener('click', () => {
  $<HTMLDialogElement>('settingsSheet').close();
  leave();
});

// ---------- Install guide ----------

type InstallPrompt = Event & { prompt(): Promise<void> };
let installer: InstallPrompt | null = null;
let phone: 'ios' | 'and' = /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? 'ios' : 'and';
if (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) document.body.classList.add('installed');
function renderInstall() {
  document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.value === phone)));
  $('steps').replaceChildren(...[1, 2, 3, 4].map((n) => {
    const li = document.createElement('li');
    li.textContent = t(`${phone}${n}` as Key);
    return li;
  }));
  $('installNow').hidden = !installer || phone !== 'and';
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installer = e as InstallPrompt;
  renderInstall();
});
window.addEventListener('appinstalled', () => document.body.classList.add('installed'));
document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.addEventListener('click', () => {
  phone = b.value as 'ios' | 'and';
  renderInstall();
}));
$('openInstall').addEventListener('click', () => openSheet('installSheet'));
$('settingsInstall').addEventListener('click', () => {
  $<HTMLDialogElement>('settingsSheet').close();
  openSheet('installSheet');
});
$('installNow').addEventListener('click', () => {
  // The browser lets each prompt be used once.
  void installer?.prompt();
  installer = null;
  renderInstall();
});

function language(next: 'he' | 'en') {
  setLang(next);
  $('lang').textContent = next === 'he' ? 'EN' : 'עב';
  document.querySelectorAll<HTMLButtonElement>('#langRow button').forEach((b) => b.setAttribute('aria-pressed', String(b.value === next)));
  renderInstall();
  renderRivals();
  if (rig) nameWeapon(chosen);
  if (state?.house) match?.render();
  else if (state) {
    renderPlayers();
    renderClipButton();
    renderCheck();
    if (mode === 'over') showResults();
  }
  document.querySelectorAll<HTMLButtonElement>('#picker button').forEach((b) => (b.lastElementChild!.textContent = t(b.value as WeaponId)));
}
$('lang').addEventListener('click', () => language(lang() === 'he' ? 'en' : 'he'));
document.querySelectorAll<HTMLButtonElement>('#langRow button').forEach((b) => b.addEventListener('click', () => language(b.value as 'he' | 'en')));

// Every button clicks; the big plates land heavier.
document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest('button');
  if (!b || (mode === 'live' && !b.closest('dialog'))) return;
  unlockSound();
  if (['play', 'join', 'start', 'allow', 'rematch'].includes(b.id)) sfx.launch();
  else sfx.tap();
}, true);

$('picker').append(
  ...WEAPONS.map((id) => {
    const b = document.createElement('button');
    b.value = id;
    b.innerHTML = `<svg viewBox="0 0 52 34" aria-hidden="true"><path d="${ICONS[id]}"/></svg><span></span>`;
    b.addEventListener('click', () => pick(id));
    return b;
  }),
);
$('swap').addEventListener('click', () => {
  if (!rig) return;
  pick(WEAPONS[(WEAPONS.indexOf(chosen) + 1) % WEAPONS.length]);
});
$('armory').addEventListener('pointermove', (e) => (e.buttons || e.pointerType === 'touch') && rig?.drag(e.movementX));

// ---------- Wiring ----------

function leave() {
  room.leave();
  goHome();
}

const playerName = () => nameInput.value.trim() || (lang() === 'en' ? t('guest') : '');
$('play').addEventListener('click', () => void enter(async () => {
  await room.create(playerName());
  const known = savedStations();
  // Optional: the room works without them.
  if (known.length >= 2) await room.stations(known).catch(() => {});
}));
$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = codeInput.value.trim().toUpperCase();
  if (code.length !== 4) return void setNote(t('codeShort'));
  codeInput.blur();
  void enter(() => room.join(code, playerName()));
});
$('leave').addEventListener('click', leave);
$('toHome').addEventListener('click', leave);
$('start').addEventListener('click', () => {
  if (cameraAllowed) return void begin();
  $('permNote').textContent = '';
  show('perms');
});
$('allow').addEventListener('click', () => void begin());
$('permBack').addEventListener('click', openLobby);
$('rematch').addEventListener('click', async () => {
  if (state?.phase !== 'over') {
    if (foe()) return startCheck();
    stopCamera();
    return openLobby();
  }
  const btn = $<HTMLButtonElement>('rematch');
  btn.disabled = true;
  try {
    await room.ready(!me()?.ready);
  } catch (e) {
    $('rematchNote').textContent = netText(e);
  } finally {
    btn.disabled = false;
  }
});
$('retry').addEventListener('click', () => (state ? openLobby() : goHome()));
for (const id of ['invite', 'partyInvite']) $(id).addEventListener('click', async () => {
  const url = inviteUrl();
  try {
    if (navigator.share) return await navigator.share({ title: 'House Titans', text: t(state?.house ? 'inviteHouse' : 'inviteText', state?.code ?? ''), url });
    await navigator.clipboard.writeText(url);
    $(id).textContent = t('copied');
    setTimeout(() => ($(id).textContent = t('invite')), 1800);
  } catch { /* the player closed the share sheet */ }
});
$('lockOn').addEventListener('click', () => {
  learning = [];
  tries = 0;
  scanning = hunting() ? toScan() : undefined;
  lockNote = '';
  $<HTMLButtonElement>('lockOn').disabled = true;
  renderCheck();
});
$('relock').addEventListener('click', () => {
  lockNote = '';
  if (hunting()) return void room.shirt(lastScanned, null).catch((e) => ($('checkText').textContent = netText(e)));
  setLock(null);
  renderCheck();
});
$('ready').addEventListener('click', async () => {
  unlockVoice();
  const btn = $<HTMLButtonElement>('ready');
  btn.disabled = true;
  try {
    await room.ready(!me()?.ready);
  } catch (e) {
    $('checkText').textContent = netText(e);
  } finally {
    btn.disabled = false;
  }
});
$('fire').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  resumeSound();
  void shoot();
});
$('game').addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('resize', resize);

// Phones pause the camera, sound and wake lock when the app is hidden.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return hangar?.pause();
  if (!document.querySelector('dialog[open]')) hangar?.play(false);
  void room.sync();
  if (mode === 'off') return;
  const id = ++session;
  try {
    const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0];
    if (track?.readyState === 'live') await video.play();
    else await openCamera(video);
    if (id !== session || mode === 'over') return;
    resumeSound();
    void keepAwake();
    void detectLoop(id);
  } catch (e) {
    if (id === session) fail(e);
  }
});

try {
  nameInput.value = localStorage.getItem('house-titans-name') ?? '';
} catch { /* storage unavailable */ }
const applyInvite = () => {
  const invited = /^#r=([A-Za-z0-9]{4})$/.exec(location.hash)?.[1];
  if (!invited || state) return;
  codeInput.value = invited.toUpperCase();
  document.body.classList.add('invited');
  openSheet('joinSheet');
  codeInput.blur();
};
let saved: string | null = null;
try {
  saved = localStorage.getItem('house-titans-weapon');
} catch { /* storage unavailable */ }
pick(WEAPONS.find((w) => w === saved) ?? 'pulse');
try {
  // One step better than last time: the phone may have been hot or busy then.
  setQuality(Math.min(3, Math.max(0, Number(localStorage.getItem(QUALITY_STORE) ?? 0) - 1 || 0)));
} catch { /* storage unavailable */ }
// Without it everything works, only slower to open.
if (import.meta.env.PROD) void navigator.serviceWorker?.register('./sw.js').catch((e) => console.warn('No fast opening', e));
$('logo').innerHTML = logo(['HOUSE', 'TITANS'], 'House Titans');
applyPrefs();
language(firstLang());
applyInvite();
const applyHouse = () => {
  const day = dailyInvite(location.hash);
  if (day && !state) {
    history.replaceState(null, '', location.pathname + location.search);
    dailyTarget = day.target;
    playDaily();
    return true;
  }
  const no = validHouse(/^#h=(\d{1,4})$/.exec(location.hash)?.[1]);
  if (!no || state) return false;
  history.replaceState(null, '', location.pathname + location.search);
  void openHouse(no);
  return true;
};
const visiting = applyHouse();
if (!visiting) void openHangar();
window.addEventListener('hashchange', () => (applyInvite(), applyHouse()));
// A fresh invitation wins over a seat left from an earlier room.
if (!visiting && !document.body.classList.contains('invited')) void room.resume().then((ok) => ok && enterRoom());
