// Printable station pages. Opened from the lobby with ?rooms=living,kitchen&lang=he.
import './print.css';
import { firstLang, setLang, t } from './i18n';
import { isRoom, ROOMS, stationCode } from './stations';

const q = new URLSearchParams(location.search);
const asked = (q.get('rooms') ?? '').split(',').filter(isRoom);
const rooms = asked.length ? asked : ROOMS.slice(0, 3);
const lang = q.get('lang');
setLang(lang === 'he' || lang === 'en' ? lang : firstLang());

const el = (tag: string, text = '', cls = '') => {
  const e = document.createElement(tag);
  e.textContent = text;
  e.className = cls;
  return e;
};
document.getElementById('pages')!.append(...rooms.map((room, i) => {
  const page = el('section');
  const roof = el('div', '', 'roof');
  roof.append(el('b', String(i + 1)), el('h2', t(room)));
  const code = el('div', '', 'code');
  code.innerHTML = stationCode(i + 1);
  page.append(roof, code, el('p', t('printHang')));
  // A spare phone or tablet can stand in for paper.
  page.addEventListener('click', () => page.classList.toggle('full'));
  return page;
}));
document.getElementById('print')!.addEventListener('click', () => window.print());
