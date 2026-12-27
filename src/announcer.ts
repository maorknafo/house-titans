import { lang } from './i18n';
import type { HitEvent } from './net';
import lines from './lines.json';
import { prefs } from './prefs';
import { duck, sfx } from './sound';

export type Line = keyof typeof lines;
/** A line only cuts off another one when it matters more. */
const URGENT: Line[] = ['titanDown', 'titanRules', 'victory', 'defeat', 'draw', 'lava', 'blackout', 'gold', 'power', 'rush', 'rushHunt'];
const weight = (id: Line) => (URGENT.includes(id) ? 2 : id === 'lastHunter' ? 1 : 0);
const CAPTION_MS = 2600;
/** The opening hit rings first, then the voice comes in over it. */
const HIT_MS = 180;

const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
let until = 0;
let current = 0;
let unlocked = false;
let timers: number[] = [];

/** The phone's own voice for the current language. Only voices that run on the phone itself. */
function voice(): SpeechSynthesisVoice | undefined {
  const code = lang() === 'he' ? /^(he|iw)\b/i : /^en\b/i;
  const all = (synth?.getVoices() ?? []).filter((v) => v.localService && code.test(v.lang.replace('_', '-')));
  // A deeper voice suits the part, where the phone offers a choice.
  return all.find((v) => /daniel|aaron|arthur|asaf|male\b/i.test(v.name) && !/female/i.test(v.name)) ?? all.find((v) => v.default) ?? all[0];
}

/** Must run inside a tap: iPhone lets a page speak only after that. */
export function unlockVoice() {
  if (!synth || unlocked) return;
  unlocked = true;
  // Some browsers fill the list only after the first request.
  synth.getVoices();
  const silent = new SpeechSynthesisUtterance(' ');
  silent.volume = 0;
  synth.speak(silent);
}

export function announce(id: Line, delayMs = 0) {
  const now = performance.now();
  const matters = weight(id);
  if (now + delayMs < until && matters <= current) return;
  hush();
  const text = lines[id][lang()];
  const length = 900 + text.length * 60;
  until = now + delayMs + length;
  current = matters;
  later(delayMs, () => {
    if (prefs.captions) document.getElementById('caption')!.textContent = text;
    later(Math.max(CAPTION_MS, length), () => (document.getElementById('caption')!.textContent = ''));
    if (!prefs.announcer || !prefs.sound) return;
    sfx.herald();
    const v = voice();
    if (!v) return;
    later(HIT_MS, () => {
      const say = new SpeechSynthesisUtterance(text);
      say.voice = v;
      say.lang = v.lang;
      say.pitch = 0.55;
      say.rate = 0.95;
      say.onstart = () => duck(true);
      say.onend = say.onerror = () => duck(false);
      synth!.speak(say);
    });
  });
}

const later = (ms: number, run: () => void) => void timers.push(window.setTimeout(run, ms));

/** Silences the announcer, for example when leaving the match. */
export function hush() {
  timers.forEach(clearTimeout);
  timers = [];
  if (until) synth?.cancel();
  until = 0;
  duck(false);
  document.getElementById('caption')!.textContent = '';
}

/** What the announcer makes of each elimination, told from this player's point of view. */
export class Story {
  spree = 0;
  nemesis = '';
  reset() {
    this.spree = 0;
    this.nemesis = '';
  }
  tell(h: HitEvent, me: string): Line | undefined {
    let line: Line | undefined;
    if (h.by === me) {
      this.spree++;
      if (this.nemesis === h.target) {
        line = 'revenge';
        this.nemesis = '';
      } else if (this.spree >= 2) line = this.spree === 2 ? 'streak2' : 'streak3';
    } else if (h.target === me) this.reset();
    if (h.target === me) this.nemesis = h.by;
    if (h.was === 'hunter' && h.state.players.filter((p) => p.role === 'hunter').length === 1) line = 'lastHunter';
    return line;
  }
}
