import './style.css';
import { renderSVG } from 'uqr';
import { allowSleep, buzz, closeCamera, keepAwake, openCamera, status, unlockFromTap } from './device';
import { PersonDetector } from './detector';
import { Effects } from './fx';
import { type Box, targetAt } from './geometry';
import { type HitEvent, NetError, Room, type RoomState } from './net';
import { resumeSound, sfx, soundState } from './sound';
import { Weapon } from './weapon';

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
const BOLT_MS = 90;
const MESSAGE_MS = 750;
const STREAK_MS = 3500;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const detector = new PersonDetector();
const room = new Room();
const fx = new Effects($<HTMLCanvasElement>('overlay'));
let weapon: Weapon | null = null;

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
/** Increases whenever the camera session starts or stops, so late results are ignored. */
let session = 0;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const show = (id: string) => screens.forEach((s) => s.toggleAttribute('hidden', s.id !== id));
const me = () => state?.players.find((p) => p.id === room.me);
const foe = () => state?.players.find((p) => p.id !== room.me);

const NET_TEXT: Record<string, string> = {
  not_found: 'לא נמצא חדר עם הקוד הזה.',
  full: 'החדר מלא, או שהקרב כבר התחיל.',
  busy: 'יש עומס כרגע. מנסים שוב בעוד כמה דקות.',
  gone: 'המקום שלך בחדר פג. מצטרפים מחדש.',
  network: 'אין חיבור לשרת. בודקים את האינטרנט ומנסים שוב.',
};
const netText = (e: unknown) => NET_TEXT[e instanceof NetError ? e.code : 'network'] ?? NET_TEXT.network;

// ---------- Home and lobby ----------

function goHome(note = '') {
  stopCamera();
  state = null;
  show('home');
  $('homeNote').textContent = note;
}

async function enter(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  $('homeNote').textContent = 'מתחבר…';
  try {
    localStorage.setItem('house-titans-name', nameInput.value.trim());
  } catch { /* storage unavailable */ }
  try {
    await action();
    history.replaceState(null, '', location.pathname + location.search);
    $('home').classList.remove('invited');
    $('homeNote').textContent = '';
    openLobby();
  } catch (e) {
    $('homeNote').textContent = netText(e);
  } finally {
    busy = false;
  }
}

const inviteUrl = () => `${location.origin}${location.pathname}#r=${state?.code}`;

function openLobby() {
  show('lobby');
  $('roomCode').textContent = state!.code;
  $('qr').innerHTML = renderSVG(inviteUrl(), { border: 0 });
  preload();
}

function preload() {
  $('load').textContent = 'טוען את זיהוי השחקנים…';
  detector.load().then(
    () => ($('load').textContent = ''),
    () => ($('load').textContent = 'הטעינה נכשלה. לחיצה על התחלה תנסה שוב.'),
  );
}

function renderPlayers() {
  const rows = [1, 2].map((slot) => {
    const p = state!.players.find((x) => x.slot === slot);
    const li = document.createElement('li');
    const tag = document.createElement('small');
    if (!p) {
      li.className = 'empty';
      li.textContent = 'מחכים לחבר…';
      return li;
    }
    li.className = p.id === room.me ? 'me' : 'foe';
    li.textContent = p.name;
    tag.textContent = !p.online ? 'מנותק' : p.ready ? 'מוכן' : p.id === room.me ? 'זה הטלפון שלך' : 'בחדר';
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
  if (had && !foe()) say('היריב יצא מהחדר', '', 2500);
  renderCheck();
};
room.onHit = (h) => onHit(h);
room.onLink = (ok) => $('link').toggleAttribute('hidden', ok);
room.onGone = () => goHome(NET_TEXT.gone);

// ---------- Camera session ----------

function errorFor(e: unknown): [string, string] {
  const name = e instanceof Error ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return ['אין גישה למצלמה', 'באייפון: הגדרות, אפליקציות, Safari, מצלמה, ולבחור ״אפשר״. באנדרואיד: לוחצים על הסמל שליד הכתובת, הרשאות, מצלמה. אם הקישור נפתח בתוך אפליקציה אחרת, פותחים אותו ב‑Safari או ב‑Chrome.'];
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return ['לא נמצאה מצלמה', 'צריך לפתוח את המשחק בטלפון עם מצלמה אחורית.'];
  if (name === 'NotReadableError') return ['המצלמה תפוסה', 'סוגרים אפליקציות אחרות שמשתמשות במצלמה ומנסים שוב.'];
  if (name === 'NotSupportedError') return ['הדפדפן לא מאפשר מצלמה', 'פותחים את הקישור ב‑Safari באייפון או ב‑Chrome באנדרואיד.'];
  return ['משהו השתבש', 'בודקים את החיבור לאינטרנט ומנסים שוב.'];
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
    note.textContent = 'פותח מצלמה…';
    await openCamera(video);
    note.textContent = 'מסיים לטעון את הזיהוי…';
    await detector.load();
    if (!state) return stopCamera();
    session++;
    show('game');
    try {
      weapon ??= new Weapon($<HTMLCanvasElement>('weapon'), COOLDOWN_MS);
    } catch (e) {
      console.warn('3D weapon unavailable', e);
    }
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
  weapon?.frame(now, dt, mode === 'live');
  fx.frame(now, dt);
  requestAnimationFrame(frame);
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
  $('checkTitle').textContent = mine ? (other ? `מחכים ל${other.name}` : 'מחכים שחבר יצטרף') : 'בדיקת מצלמה';
  $('checkText').textContent = mine ? 'הקרב יתחיל כששני השחקנים מוכנים.' : 'מכוונים לחבר. כשהכוונת ורודה, הזיהוי עובד.';
  $('ready').textContent = mine ? 'עוד רגע, לא מוכן' : 'מוכן לקרב';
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
      return say('קרב!', '', 800);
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
  sfx.fire();
  weapon?.fire(now);
  fx.bolt(weapon?.muzzleAt(innerWidth, innerHeight) ?? { x: innerWidth * 0.75, y: innerHeight });
  if (!calm.matches) $('stage').animate([{ transform: 'none' }, { transform: 'translateY(5px) scale(1.012)' }, { transform: 'none' }], 110);
  let target: Box | null;
  try {
    const [found] = await Promise.all([seen, wait(BOLT_MS)]);
    target = targetAt(found, innerWidth / 2, innerHeight / 2);
  } catch (e) {
    if (id === session) fail(e);
    return;
  }
  if (id !== session) return;
  if (target) {
    streak = now - streakAt < STREAK_MS ? streak + 1 : 1;
    streakAt = now;
    fx.impact(target);
    sfx.impact(streak);
    buzz([25, 30, 55]);
    note(streak > 1 ? `פגיעה ×${streak}` : 'פגיעה!', true);
  } else {
    streak = 0;
    fx.miss();
    sfx.fizzle();
    note('החטאה');
  }
  try {
    const r = await room.shoot(!!target);
    if (target && !r.ok && id === session) note('לא נספר');
    setHits(room.me, r.hits);
  } catch (e) {
    if (id !== session) return;
    if (target) note('אין חיבור, לא נספר');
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
  say('נפגעת!', 'hurt', 650);
  if (calm.matches) return;
  const jolt = [[-14, 8], [12, -9], [-9, -6], [6, 5], [-3, 2], [0, 0]].map(([x, y], i) => ({
    transform: `translate(${x}px,${y}px) rotate(${x / 9}deg) scale(1.05)`,
    filter: i < 3 ? 'contrast(1.5) saturate(2.2) hue-rotate(-25deg)' : 'none',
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
  weapon?.resize(innerWidth, innerHeight);
}

// ---------- Wiring ----------

function leave() {
  room.leave();
  goHome();
}

$('create').addEventListener('click', () => void enter(() => room.create(nameInput.value)));
$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = codeInput.value.trim().toUpperCase();
  if (code.length !== 4) return void ($('homeNote').textContent = 'מקלידים את 4 התווים של קוד החדר.');
  codeInput.blur();
  void enter(() => room.join(code, nameInput.value));
});
$('leave').addEventListener('click', leave);
$('exit').addEventListener('click', leave);
$('start').addEventListener('click', () => void begin());
$('retry').addEventListener('click', () => (state ? openLobby() : goHome()));
$('invite').addEventListener('click', async () => {
  const url = inviteUrl();
  try {
    if (navigator.share) return await navigator.share({ title: 'House Titans', text: `בואו לקרב! קוד החדר: ${state?.code}`, url });
    await navigator.clipboard.writeText(url);
    $('invite').textContent = 'הקישור הועתק';
    setTimeout(() => ($('invite').textContent = 'שליחת הזמנה'), 1800);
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
  if (document.hidden) return;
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
  $('home').classList.add('invited');
};
applyInvite();
window.addEventListener('hashchange', applyInvite);
// A fresh invitation wins over a seat left from an earlier room.
if (!$('home').classList.contains('invited')) void room.resume().then((ok) => ok && openLobby());
