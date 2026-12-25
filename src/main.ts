import './style.css';
import { allowSleep, closeCamera, keepAwake, openCamera, resumeAudio, shotFeedback, status, unlockFromTap } from './device';
import { PersonDetector } from './detector';
import { type Box, targetAt } from './geometry';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const screens = ['home', 'game', 'error'].map((id) => $(id));
const video = $<HTMLVideoElement>('cam');
const overlay = $<HTMLCanvasElement>('overlay');
const draw = overlay.getContext('2d')!;
const start = $<HTMLButtonElement>('start');
const loadNote = $('load');
const lock = $('lock');

/** Local test cooldown. From step 2 the server owns it. */
const COOLDOWN_MS = 450;
/** Rest between detections so the page stays responsive and the phone stays cooler. */
const MIN_GAP_MS = 35;
const MESSAGE_MS = 650;

const detector = new PersonDetector();
let running = false;
let busy = false;
let timer = 0;
let hits = 0;
let shots = 0;
let lastShot = -Infinity;
let messageUntil = 0;
let rate = 0;
let lastDetect = 0;
let boxes: Box[] = [];

const show = (id: string) => screens.forEach((s) => (s.hidden = s.id !== id));

function preload() {
  loadNote.textContent = 'טוען את זיהוי השחקנים…';
  detector.load().then(
    () => (loadNote.textContent = 'הזיהוי מוכן'),
    () => (loadNote.textContent = 'הטעינה נכשלה. לחיצה על התחלה תנסה שוב.'),
  );
}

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
  stop();
  const [title, text] = errorFor(e);
  $('errTitle').textContent = title;
  $('errText').textContent = text;
  $('errCode').textContent = e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 160) : String(e).slice(0, 160);
  show('error');
}

async function begin() {
  if (busy) return;
  busy = true;
  start.disabled = true;
  // Keep first: iPhone requires these requests inside the tap itself.
  const unlocked = unlockFromTap();
  try {
    await unlocked;
    loadNote.textContent = 'פותח מצלמה…';
    await openCamera(video);
    loadNote.textContent = 'מסיים לטעון את הזיהוי…';
    await detector.load();
    hits = shots = 0;
    updateScore();
    running = true;
    show('game');
    resize();
    void keepAwake();
    schedule(0);
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
    start.disabled = false;
    loadNote.textContent = '';
  }
}

function stop() {
  running = false;
  clearTimeout(timer);
  boxes = [];
  closeCamera(video);
  allowSleep();
}

const schedule = (ms: number) => {
  clearTimeout(timer);
  timer = window.setTimeout(tick, ms);
};

function tick() {
  if (!running || document.hidden) return;
  try {
    scan();
  } catch (e) {
    return fail(e);
  }
  schedule(MIN_GAP_MS);
}

/** Runs detection on the current frame and returns the person under the crosshair. */
function scan(): Box | null {
  boxes = detector.detect(video, innerWidth, innerHeight);
  const now = performance.now();
  rate = rate * 0.8 + (1000 / Math.max(1, now - lastDetect)) * 0.2;
  lastDetect = now;
  const target = targetAt(boxes, innerWidth / 2, innerHeight / 2);
  render(target);
  return target;
}

function render(target: Box | null) {
  draw.clearRect(0, 0, innerWidth, innerHeight);
  for (const b of boxes) {
    draw.strokeStyle = b === target ? '#ff3d7f' : '#e6f6f5';
    draw.lineWidth = b === target ? 3 : 1.5;
    draw.strokeRect(b.x, b.y, b.w, b.h);
  }
  $('reticle').classList.toggle('on', !!target);
  if (performance.now() > messageUntil) {
    lock.className = '';
    lock.textContent = target ? 'נעול על שחקן' : '';
  }
  const debug = $('debug');
  if (debug.hidden) return;
  const top = boxes.reduce((m, b) => Math.max(m, b.score), 0);
  const rows: [string, string][] = [
    ['people', `${boxes.length}${top ? ` (${Math.round(top * 100)}%)` : ''}`],
    ['detect', `${Math.round(detector.lastMs)} ms`],
    ['rate', `${rate.toFixed(1)} /s`],
    ['engine', detector.delegate],
    ['camera', `${video.videoWidth}x${video.videoHeight}`],
    ['motion', status.motion],
    ['sound', status.sound],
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

function updateScore() {
  $('hits').textContent = String(hits);
  $('shots').textContent = String(shots);
}

function shoot() {
  const now = performance.now();
  if (!running || now - lastShot < COOLDOWN_MS) return;
  lastShot = now;
  let target: Box | null;
  try {
    // A fresh detection decides the shot, never a remembered one.
    target = scan();
  } catch (e) {
    return fail(e);
  }
  shots++;
  if (target) hits++;
  updateScore();
  lock.className = target ? 'hit' : '';
  lock.textContent = target ? 'פגיעה!' : 'החטאה';
  messageUntil = performance.now() + MESSAGE_MS;
  $('flash').animate([{ opacity: target ? 0.5 : 0.18, background: target ? '#c6ff3d' : '#e6f6f5' }, { opacity: 0, background: target ? '#c6ff3d' : '#e6f6f5' }], 180);
  shotFeedback(!!target);
}

function resize() {
  const r = Math.min(devicePixelRatio, 2);
  overlay.width = innerWidth * r;
  overlay.height = innerHeight * r;
  draw.setTransform(r, 0, 0, r, 0, 0);
}

start.addEventListener('click', begin);
$('retry').addEventListener('click', () => {
  show('home');
  preload();
});
$('exit').addEventListener('click', () => {
  stop();
  show('home');
  loadNote.textContent = 'הזיהוי מוכן';
});
$('debugBtn').addEventListener('click', () => ($('debug').hidden = !$('debug').hidden));
$('fire').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  resumeAudio();
  shoot();
});
$('game').addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('resize', resize);

// Phones pause the camera, sound and wake lock when the app is hidden.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !running) return;
  try {
    const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0];
    if (track?.readyState === 'live') await video.play();
    else await openCamera(video);
    if (!running) return closeCamera(video);
    resumeAudio();
    void keepAwake();
    schedule(0);
  } catch (e) {
    if (running) fail(e);
  }
});

preload();
