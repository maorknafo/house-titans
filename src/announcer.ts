import { lang } from './i18n';
import lines from './lines.json';
import { prefs } from './prefs';
import { decode, speak } from './sound';

export type Line = keyof typeof lines;
/** A line only cuts off another one when it matters more. */
const URGENT: Line[] = ['titanDown', 'titanRules', 'victory', 'defeat', 'draw', 'lava', 'blackout'];
const CAPTION_MS = 2400;

const clips = new Map<string, AudioBuffer>();
let loaded = '';
let until = 0;
let urgent = false;
let stop: (() => void) | null = null;
let timer = 0;
let hide = 0;

/** Fetched while the player gets ready. A missing clip leaves only its caption. */
export async function loadVoice() {
  const l = lang();
  if (loaded === l || !prefs.announcer) return;
  loaded = l;
  await Promise.all((Object.keys(lines) as Line[]).map(async (id) => {
    if (clips.has(`${l}/${id}`)) return;
    try {
      const res = await fetch(`./voice/${l}/${id}.mp3`);
      if (!res.ok) throw new Error(String(res.status));
      const clip = await decode(await res.arrayBuffer());
      if (clip) clips.set(`${l}/${id}`, clip);
      else loaded = '';
    } catch (e) {
      loaded = '';
      console.warn('No voice for', id, e);
    }
  }));
}

export function announce(id: Line, delayMs = 0) {
  const now = performance.now();
  const matters = URGENT.includes(id);
  if (now + delayMs < until && !(matters && !urgent) && !(matters && delayMs)) return;
  hush();
  const clip = prefs.announcer && prefs.sound ? clips.get(`${lang()}/${id}`) : undefined;
  const ms = Math.max(CAPTION_MS, (clip?.duration ?? 0) * 1000 + 300);
  until = now + delayMs + (clip ? clip.duration * 1000 : 900);
  urgent = matters;
  const play = () => {
    if (clip) stop = speak(clip);
    const box = document.getElementById('caption')!;
    box.textContent = prefs.captions ? lines[id][lang()] : '';
    clearTimeout(hide);
    hide = window.setTimeout(() => (box.textContent = ''), ms);
  };
  if (delayMs) timer = window.setTimeout(play, delayMs);
  else play();
}

/** Silences the announcer, for example when leaving the match. */
export function hush() {
  clearTimeout(timer);
  clearTimeout(hide);
  stop?.();
  stop = null;
  until = 0;
  document.getElementById('caption')!.textContent = '';
}
