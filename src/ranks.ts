import { buzz } from './device';
import { type Key, t } from './i18n';
import { BEAMS, type Gain, GIFTS, METALS, type MissionId, MISSIONS, opens, PAINTS, type Part, progress, rankOf, RANKS, STEPS, swap, wear } from './progress';
import { sfx } from './sound';

const $ = (id: string) => document.getElementById(id)!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.textContent = text;
  return e;
};
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
export const rankName = (rank: number) => t('rankNames').split(',')[rank - 1];

const rankLine = (rank: number) => t('rankIs', rank, rankName(rank));

/** The helmet of the game, cast in the metal of the rank. */
export function badge(rank: number) {
  const b = el('i', 'badge');
  const [light, dark] = METALS[rank - 1];
  b.style.setProperty('--m', light);
  b.style.setProperty('--n', dark);
  b.dataset.n = String(rank);
  b.setAttribute('role', 'img');
  b.setAttribute('aria-label', t('rankIs', rank, rankName(rank)));
  return b;
}
const bar = (part: number) => {
  const b = el('span', 'xp');
  const i = el('i');
  i.style.transform = `scaleX(${part})`;
  b.append(i);
  return b;
};
export const missionText = (id: MissionId) => t(`m_${id}` as Key, MISSIONS[id].goal);
const swatch = (part: Part, at: number) => {
  const s = el('i', 'swatch');
  const p = PAINTS[at];
  s.style.background = part === 'beam' ? hex(BEAMS[at]) : `linear-gradient(135deg,${hex(p.gun)} 50%,${hex(p.ceramic)} 50%)`;
  return s;
};
const partName = (part: Part, at: number) => t(part === 'beam' ? 'beamNames' : 'paintNames').split(',')[at];

/** Something about the colours changed. */
let changed: () => void = () => {};
export function onColours(f: () => void) {
  changed = f;
}

export function renderRank() {
  const p = progress();
  const r = rankOf(p.xp);
  const words = el('span', 'words');
  words.append(el('b', '', rankLine(r.rank)), el('span', '', r.need ? `${r.have} / ${r.need}` : t('rankTop')));
  words.lastElementChild!.setAttribute('dir', r.need ? 'ltr' : 'auto');
  $('openRank').replaceChildren(badge(r.rank), words, bar(r.part));
  $('openRank').setAttribute('aria-label', `${rankLine(r.rank)}. ${t('missions')}`);

  $('rankHead').replaceChildren(badge(r.rank), bar(r.part));
  $('rankTitle').textContent = rankLine(r.rank);
  $('rankText').textContent = r.need ? t('rankNext', r.need - r.have, rankName(r.rank + 1)) : t('rankTop');
  $('missionList').replaceChildren(...p.open.map((o) => {
    const { goal, xp } = MISSIONS[o.id];
    const li = el('li');
    const text = el('p', '', missionText(o.id));
    const count = el('small', '', `${o.have}/${goal}`);
    count.dir = 'ltr';
    const pay = el('b', '', `+${xp}`);
    pay.dir = 'ltr';
    const other = el('button', '', '⟳');
    other.setAttribute('aria-label', `${t('missionSwap')}: ${missionText(o.id)}`);
    other.addEventListener('click', () => {
      swap(o.id);
      sfx.slide();
      renderRank();
    });
    li.append(text, pay, other, bar(o.have / goal), count);
    return li;
  }));
  $('rankList').replaceChildren(...STEPS.map((_, i) => {
    const li = el('li', i + 2 <= r.rank ? 'on' : '');
    const { part, at } = GIFTS[i];
    li.append(badge(i + 2), el('b', '', String(i + 2)), el('span', '', rankName(i + 2)), el('small', '', `${t(part)} ${partName(part, at)}`), swatch(part, at));
    return li;
  }));
  renderLooks();
}

/** What the numbers mean, while there are any. */
export const hint = () => ($('lookNote').textContent = rankOf(progress().xp).rank < RANKS ? t('looksHint') : '');

/** The colours, under the weapon they are tried on. */
export function renderLooks() {
  const p = progress();
  const { rank } = rankOf(p.xp);
  for (const part of ['beam', 'paint'] as const) {
    const all = part === 'beam' ? BEAMS : PAINTS;
    $(`${part}Row`).replaceChildren(...all.map((_, at) => {
      const b = el('button');
      const from = opens(part, at);
      b.append(swatch(part, at));
      b.setAttribute('aria-pressed', String(p[part] === at));
      b.setAttribute('aria-label', partName(part, at) + (from > rank ? `, ${t('opensAt', rankName(from))}` : ''));
      if (from > rank) {
        b.classList.add('shutOff');
        b.append(el('small', '', String(from)));
      }
      b.addEventListener('click', () => {
        if (from > rank) {
          sfx.miss();
          $('lookNote').textContent = t('opensAt', rankName(from));
          return;
        }
        hint();
        put(part, at);
      });
      return b;
    }));
  }
}
function put(part: Part, at: number) {
  wear(part, at);
  sfx.slide();
  changed();
  renderLooks();
}

/** What a round was worth, on the screen of its results. The bar fills once, when it is new. */
export function showGain(root: HTMLElement, gain: Gain | null, fresh: boolean) {
  root.hidden = !gain;
  if (!gain) return;
  const [was, now] = [rankOf(gain.from), rankOf(gain.to)];
  const up = now.rank > was.rank;
  const line = el('p', 'line');
  const sum = el('b', '', `+${gain.total}`);
  sum.dir = 'ltr';
  line.append(el('span', '', rankLine(now.rank)), sum);
  const track = bar(now.part);
  const box = el('div');
  box.append(line, track);
  const top = el('div', 'top');
  const icon = badge(now.rank);
  top.append(icon, box);
  root.replaceChildren(top);
  for (const id of gain.done) {
    const li = el('p', 'did', missionText(id));
    const b = el('b', '', `+${MISSIONS[id].xp}`);
    b.dir = 'ltr';
    li.append(b);
    root.append(li);
  }
  for (let r = was.rank + 1; r <= now.rank; r++) {
    const { part, at } = GIFTS[r - 2];
    const p = el('p', 'gift');
    p.append(swatch(part, at), el('span', '', t('rankUp', rankName(r), `${t(part)} ${partName(part, at)}`)));
    const b = el('button', '', t(progress()[part] === at ? 'worn' : 'wearIt'));
    b.disabled = progress()[part] === at;
    b.addEventListener('click', () => {
      put(part, at);
      b.textContent = t('worn');
      b.disabled = true;
    });
    p.append(b);
    root.append(p);
  }
  if (!fresh) return;
  const fill = track.firstElementChild!;
  const part = (n: number) => ({ transform: `scaleX(${n})` });
  // Through the end of the old rank and on into the new one.
  fill.animate(up ? [part(was.part), { ...part(1), offset: 0.55 }, { ...part(0), offset: 0.56 }, part(now.part)] : [part(was.part), part(now.part)], { duration: up ? 1500 : 900, delay: 500, easing: 'ease-out', fill: 'backwards' });
  if (up) {
    icon.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.7) rotate(-8deg)' }, { transform: 'none' }], { duration: 600, delay: 1300 });
    window.setTimeout(() => {
      if (root.isConnected && root.offsetParent) sfx.power('gold');
      buzz([40, 40, 120]);
    }, 1300);
  }
}
