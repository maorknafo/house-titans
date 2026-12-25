import './style.css';
import { renderSVG } from 'uqr';
import { allowSleep, buzz, closeCamera, keepAwake, openCamera, status, unlockFromTap } from './device';
import { PersonDetector } from './detector';
import { Effects } from './fx';
import { type Box, targetAt } from './geometry';
import { type HitEvent, NetError, Room, type RoomState } from './net';
import type { Hangar } from './home/hangar';
import { firstLang, type Key, lang, setLang, t } from './i18n';
import { logo } from './logo';
import { resumeSound, setMuted, sfx, soundState, unlockSound } from './sound';
import type { WeaponId } from './weapons/models';
import { Rig, WEAPONS } from './weapons/rig';

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const screens = ['home', 'lobby', 'game', 'error'].map((id) => $(id));
const video = $<HTMLVideoElement>('cam');
const nameInput = $<HTMLInputElement>('name');
const codeInput = $<HTMLInputElement>('code');
const lock = $('lock');
const big = $('big');

/** Slightly longer than the server's 500 ms, so network jitter does not cost valid shots. */
const COOLDOWN_MS = 560;
/** Rest between detections so the phone stays cooler. */
const MIN_GAP_MS = 30;
const MESSAGE_MS = 750;
const STREAK_MS = 3500;
/** Shown on a hit. The match rule itself belongs to the server. */
const DAMAGE = 20;
const SLOW_FRAME_S = 0.027;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const detector = new PersonDetector();
const room = new Room();
const fx = new Effects($<HTMLCanvasElement>('overlay'), video);
let rig: Rig | null = null;

/** check: camera test and waiting. count: server countdown. live: shots count. */
let mode: 'off' | 'check' | 'count' | 'live' = 'off';
let state: RoomState | null = null;
let busy = false;
let detectTimer = 0;
let countTimer = 0;
let lastShot = -Infinity;
let messageUntil = 0;
let streak = 0;
let streakAt = 0;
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
const foe = () => state?.players.find((p) => p.id !== room.me);

const netText = (e: unknown) => t(e instanceof NetError && ['not_found', 'full', 'busy', 'gone'].includes(e.code) ? (e.code as Key) : 'network');

// ---------- Home and lobby ----------

const setNote = (text: string) => ($('homeNote').textContent = $('joinNote').textContent = text);

function goHome(note = '') {
  stopCamera();
  state = null;
  show('home');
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
    openLobby();
  } catch (e) {
    setNote(netText(e));
  } finally {
    busy = false;
  }
}

const inviteUrl = () => `${location.origin}${location.pathname}#r=${state?.code}`;

function openLobby() {
  closeHangar();
  document.querySelectorAll('dialog').forEach((d) => d.close());
  show('lobby');
  $('roomCode').textContent = state!.code;
  $('qr').innerHTML = renderSVG(inviteUrl(), { border: 0 });
  preload();
}

function preload() {
  $('load').textContent = t('loadDetect');
  detector.load().then(
    () => ($('load').textContent = ''),
    () => ($('load').textContent = t('loadFail')),
  );
}

function renderPlayers() {
  const rows = [1, 2].map((slot) => {
    const p = state!.players.find((x) => x.slot === slot);
    const li = document.createElement('li');
    const tag = document.createElement('small');
    if (!p) {
      li.className = 'empty';
      li.textContent = t('waiting');
      return li;
    }
    li.className = p.id === room.me ? 'me' : 'foe';
    li.textContent = p.name;
    tag.textContent = !p.online ? t('offline') : p.ready ? t('ready') : p.id === room.me ? t('thisPhone') : t('inRoom');
    if (p.ready) tag.className = 'rdy';
    li.append(tag);
    return li;
  });
  $('players').replaceChildren(...rows);
}

room.onState = (s) => {
  const had = foe();
  state = s;
  renderPlayers();
  renderScore();
  if (mode === 'off') return;
  if (s.phase === 'live') {
    if (mode === 'check') startCountdown(s.startsIn ?? 0);
  } else if (mode !== 'check') {
    startCheck();
  }
  if (had && !foe()) say(t('foeLeft'), '', 2500);
  renderCheck();
};
room.onHit = (h) => onHit(h);
room.onLink = (ok) => $('link').toggleAttribute('hidden', ok);
room.onGone = () => goHome(t('gone'));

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
  $<HTMLButtonElement>('start').disabled = true;
  // Keep first: iPhone requires these requests inside the tap itself.
  const unlocked = unlockFromTap();
  const note = $('load');
  try {
    await unlocked;
    note.textContent = t('openCam');
    await openCamera(video);
    note.textContent = t('loadLast');
    await detector.load();
    if (!state) return stopCamera();
    session++;
    show('game');
    rig?.mount($('hands'), 'hand');
    if (rig) sfx.equip(rig.id);
    startCheck();
    resize();
    void keepAwake();
    void detectLoop(session);
    lastFrame = performance.now();
    requestAnimationFrame(frame);
    if (state.phase === 'live') startCountdown(state.startsIn ?? 0);
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
    $<HTMLButtonElement>('start').disabled = false;
    note.textContent = '';
  }
}

function stopCamera() {
  session++;
  mode = 'off';
  clearTimeout(detectTimer);
  clearTimeout(countTimer);
  boxes = [];
  fx.clear();
  big.textContent = lock.textContent = '';
  closeCamera(video);
  allowSleep();
}

async function detectLoop(id: number) {
  if (id !== session || document.hidden) return;
  try {
    const found = await detector.detect(video, innerWidth, innerHeight);
    if (id !== session) return;
    applyBoxes(found);
  } catch (e) {
    if (id === session) fail(e);
    return;
  }
  clearTimeout(detectTimer);
  detectTimer = window.setTimeout(() => void detectLoop(id), MIN_GAP_MS);
}

function applyBoxes(found: Box[]) {
  boxes = found;
  const now = performance.now();
  rate = rate * 0.8 + (1000 / Math.max(1, now - lastDetect)) * 0.2;
  lastDetect = now;
  const target = targetAt(boxes, innerWidth / 2, innerHeight / 2);
  fx.track(target);
  $('reticle').classList.toggle('on', !!target);
  if (now > messageUntil) {
    lock.className = '';
    lock.textContent = '';
  }
  renderDebug();
}

function frame(now: number) {
  if (mode === 'off') return;
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  rig?.frame(now, dt, mode === 'live' || mode === 'count');
  fx.frame(dt, rig);
  watchSpeed(dt);
  requestAnimationFrame(frame);
}

/** Sheds pixels and particles if the phone stays slow, so aiming remains smooth. */
function watchSpeed(dt: number) {
  frameAvg += (dt - frameAvg) * 0.04;
  slowFrames = frameAvg > SLOW_FRAME_S ? slowFrames + 1 : 0;
  if (slowFrames < 60) return;
  slowFrames = -120;
  frameAvg = 0.016;
  rig?.lowerQuality();
  fx.lowerQuality();
}

// ---------- Match flow ----------

function startCheck() {
  mode = 'check';
  clearTimeout(countTimer);
  big.textContent = '';
  streak = 0;
  renderCheck();
}

function renderCheck() {
  $('check').toggleAttribute('hidden', mode !== 'check');
  if (mode !== 'check') return;
  const mine = !!me()?.ready;
  const other = foe();
  $('checkTitle').textContent = mine ? (other ? t('waitFor', other.name) : t('waitJoin')) : t('camCheck');
  $('checkText').textContent = mine ? t('bothReady') : t('aimFriend');
  $('ready').textContent = mine ? t('notReady') : t('imReady');
}

function startCountdown(ms: number) {
  mode = 'count';
  renderCheck();
  const end = performance.now() + ms;
  const tick = () => {
    const left = Math.ceil((end - performance.now()) / 1000);
    if (left <= 0) {
      mode = 'live';
      renderScore();
      if (ms > 0) {
        sfx.go();
        buzz([120]);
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
  big.className = cls || (/^\d$/.test(text) ? '' : 'hurt');
  big.getAnimations().forEach((a) => a.cancel());
  big.animate(
    [{ opacity: 0, transform: 'scale(1.7)' }, { opacity: 1, transform: 'scale(1)', offset: 0.18 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }],
    { duration: ms, easing: 'ease-out', fill: 'forwards' },
  );
}

function note(text: string, hit = false) {
  lock.className = hit ? 'hit' : '';
  lock.textContent = text;
  messageUntil = performance.now() + MESSAGE_MS;
  if (hit && !calm.matches) lock.animate([{ transform: 'scale(1.6)' }, { transform: 'scale(1)' }], { duration: 160, easing: 'ease-out' });
}

async function shoot() {
  const now = performance.now();
  if (mode !== 'live' || now - lastShot < COOLDOWN_MS) return;
  lastShot = now;
  const id = session;
  // The frame is captured at the tap, so the shot is judged on what was under the crosshair then.
  const seen = detector.detect(video, innerWidth, innerHeight);
  rig?.fire(now);
  const kind = rig?.id ?? 'pulse';
  sfx.fire(kind);
  fx.fire(kind, rig?.muzzle() ?? { x: innerWidth * 0.75, y: innerHeight });
  if (!calm.matches) $('stage').animate([{ transform: 'none' }, { transform: 'translateY(5px) scale(1.012)' }, { transform: 'none' }], 110);
  let target: Box | null;
  try {
    // Effects never delay this: the hit is decided and sent as soon as detection answers.
    target = targetAt(await seen, innerWidth / 2, innerHeight / 2);
  } catch (e) {
    if (id === session) fail(e);
    return;
  }
  if (id !== session) return;
  if (target) {
    streak = now - streakAt < STREAK_MS ? streak + 1 : 1;
    streakAt = now;
    fx.impact(target, DAMAGE, kind);
    sfx.impact(streak, kind);
    buzz([25, 30, 55]);
    note(streak > 1 ? t('streak', streak) : t('hit'), true);
  } else {
    streak = 0;
    fx.miss();
    sfx.miss();
    note(t('miss'));
  }
  try {
    const r = await room.shoot(!!target);
    if (target && !r.ok && id === session) note(t('notCounted'));
    setHits(room.me, r.hits);
  } catch (e) {
    if (id !== session) return;
    if (target) note(t('noLink'));
    if ((e as NetError).code === 'gone') void room.sync();
  }
}

function onHit(h: HitEvent) {
  setHits(h.by, h.hits);
  if (h.target !== room.me || mode !== 'live') return;
  streak = 0;
  fx.hurt();
  sfx.hurt();
  buzz([90, 40, 140]);
  say(t('hurt'), 'hurt', 650);
  if (calm.matches) return;
  const jolt = [[-14, 8], [12, -9], [-9, -6], [6, 5], [-3, 2], [0, 0]].map(([x, y], i) => ({
    transform: `translate(${x}px,${y}px) rotate(${x / 9}deg) scale(1.05)`,
    filter: i < 3 ? 'contrast(1.35) saturate(1.5) sepia(.35) brightness(1.15)' : 'none',
  }));
  $('stage').animate([...jolt, { transform: 'none', filter: 'none' }], { duration: 380, easing: 'ease-out' });
}

/** Counts only grow within a match; a new match arrives as a full state. */
function setHits(id: string, hits: number) {
  const p = state?.players.find((x) => x.id === id);
  if (!p || hits <= p.hits) return;
  p.hits = hits;
  renderScore();
}

function renderScore() {
  $('hits').textContent = String(me()?.hits ?? 0);
  $('foeHits').textContent = String(foe()?.hits ?? 0);
  $('myName').textContent = me()?.name ?? '';
  $('foeName').textContent = foe()?.name ?? '';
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
    ['frame', `${Math.round(frameAvg * 1000)} ms`],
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

// ---------- Weapons (cosmetic: identical stats) ----------

const ICONS: Record<WeaponId, string> = {
  pulse: 'M4 12h12l3-4h26l3 5v7H34l-3 0-2 11h-8l2-11h-7l-3-4H4z',
  plasma: 'M3 8l7 3h9V7h11v3h5V6h15v16H38l-2 9h-8l1-9H19v-4h-9l-7 3 4-7z',
  rail: 'M2 9h26l4 2h18v9H40l-2 10h-6l1-10h-7l-4-3H2l20-4zM32 4h12v5H32z',
};

try {
  rig = new Rig(COOLDOWN_MS);
  rig.onReady = () => mode === 'live' && sfx.ready(rig!.id);
  rig.onOverheat = () => sfx.overheat();
} catch (e) {
  console.warn('3D weapons unavailable', e);
  document.body.classList.add('nogun');
}

function pick(id: WeaponId) {
  if (!rig) return;
  rig.select(id, performance.now());
  if (mode !== 'off' || $<HTMLDialogElement>('weaponSheet').open) sfx.equip(id);
  document.querySelectorAll<HTMLButtonElement>('#picker button').forEach((b) => b.setAttribute('aria-pressed', String(b.value === id)));
  $('swap').innerHTML = `<svg viewBox="0 0 52 34"><path d="${ICONS[id]}"/></svg>`;
  $('weapon').querySelector('path')!.setAttribute('d', ICONS[id]);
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

function openSheet(id: 'joinSheet' | 'weaponSheet') {
  sfx.slide();
  setNote('');
  $<HTMLDialogElement>(id).showModal();
  if (id === 'joinSheet') {
    joinName.value = nameInput.value;
    return codeInput.focus();
  }
  hangar?.pause();
  rig?.mount($('armory'), 'inspect');
  resize();
  spinArmory();
}
document.querySelectorAll<HTMLDialogElement>('dialog').forEach((d) => {
  d.addEventListener('close', () => {
    if (!$('home').hidden) hangar?.play(false);
  });
  // A tap on the darkened area closes the sheet.
  d.addEventListener('click', (e) => (e.target === d || (e.target as Element).classList.contains('shut')) && d.close());
});
// The same name, editable on the home screen and in the join sheet.
const joinName = $<HTMLInputElement>('joinName');
joinName.addEventListener('input', () => (nameInput.value = joinName.value));
$('openJoin').addEventListener('click', () => openSheet('joinSheet'));
$('weapon').addEventListener('click', () => openSheet('weaponSheet'));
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

let mutedNow = false;
function mute(m: boolean) {
  mutedNow = m;
  setMuted(m);
  $('mute').classList.toggle('off', m);
  $('mute').setAttribute('aria-label', t(m ? 'unmute' : 'mute'));
  try {
    localStorage.setItem('house-titans-muted', m ? '1' : '');
  } catch { /* storage unavailable */ }
}
$('mute').addEventListener('click', () => mute(!mutedNow));

function language(next: 'he' | 'en') {
  setLang(next);
  $('lang').textContent = next === 'he' ? 'EN' : 'עב';
  mute(mutedNow);
  document.querySelectorAll<HTMLButtonElement>('#picker button').forEach((b) => (b.textContent = t(b.value as WeaponId)));
}
$('lang').addEventListener('click', () => language(lang() === 'he' ? 'en' : 'he'));

// Every button clicks; the big plates land heavier.
document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest('button');
  if (!b || mode === 'live') return;
  unlockSound();
  if (b.id === 'play' || b.id === 'join' || b.id === 'start') sfx.launch();
  else sfx.tap();
}, true);

$('picker').append(
  ...WEAPONS.map((id) => {
    const b = document.createElement('button');
    b.value = id;
    b.addEventListener('click', () => pick(id));
    return b;
  }),
);
$('swap').addEventListener('click', () => {
  if (!rig) return;
  pick(WEAPONS[(WEAPONS.indexOf(rig.target) + 1) % WEAPONS.length]);
});
$('armory').addEventListener('pointermove', (e) => (e.buttons || e.pointerType === 'touch') && rig?.drag(e.movementX));

// ---------- Wiring ----------

function leave() {
  room.leave();
  goHome();
}

const playerName = () => nameInput.value.trim() || (lang() === 'en' ? t('guest') : '');
$('play').addEventListener('click', () => void enter(() => room.create(playerName())));
$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = codeInput.value.trim().toUpperCase();
  if (code.length !== 4) return void setNote(t('codeShort'));
  codeInput.blur();
  void enter(() => room.join(code, playerName()));
});
$('leave').addEventListener('click', leave);
$('exit').addEventListener('click', leave);
$('start').addEventListener('click', () => void begin());
$('retry').addEventListener('click', () => (state ? openLobby() : goHome()));
$('invite').addEventListener('click', async () => {
  const url = inviteUrl();
  try {
    if (navigator.share) return await navigator.share({ title: 'House Titans', text: t('inviteText', state?.code ?? ''), url });
    await navigator.clipboard.writeText(url);
    $('invite').textContent = t('copied');
    setTimeout(() => ($('invite').textContent = t('invite')), 1800);
  } catch { /* the player closed the share sheet */ }
});
$('ready').addEventListener('click', async () => {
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
$('debugBtn').addEventListener('click', () => $('debug').toggleAttribute('hidden'));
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
    if (id !== session) return;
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
$('logo').innerHTML = logo(['HOUSE', 'TITANS'], 'House Titans');
try {
  mutedNow = localStorage.getItem('house-titans-muted') === '1';
} catch { /* storage unavailable */ }
language(firstLang());
applyInvite();
void openHangar();
window.addEventListener('hashchange', applyInvite);
// A fresh invitation wins over a seat left from an earlier room.
if (!document.body.classList.contains('invited')) void room.resume().then((ok) => ok && openLobby());
