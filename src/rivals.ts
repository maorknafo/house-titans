// Duel records against each friend, kept only on this phone.
const TAG = 'house-titans-tag';
const STORE = 'house-titans-rivals';
const KEEP = 12;

export interface Rival { tag: string; name: string; won: number; lost: number; drawn: number; last: 'win' | 'lose' | 'draw'; at: number }

const isRival = (r: unknown): r is Rival => {
  const x = r as Rival;
  return !!x && typeof x.tag === 'string' && typeof x.name === 'string' && [x.won, x.lost, x.drawn, x.at].every(Number.isFinite);
};

function read(): { rivals: Rival[]; counted: string } {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    return { rivals: Array.isArray(v.rivals) ? v.rivals.filter(isRival) : [], counted: String(v.counted ?? '') };
  } catch {
    return { rivals: [], counted: '' };
  }
}

function write(v: ReturnType<typeof read>) {
  try {
    localStorage.setItem(STORE, JSON.stringify(v));
  } catch { /* storage unavailable */ }
}

/** Most recent first. */
export const rivals = () => read().rivals.sort((a, b) => b.at - a.at);
export const rivalOf = (tag: string | null | undefined) => (tag ? read().rivals.find((r) => r.tag === tag) : undefined);

/** `round` names the finished round, so a reload on the results screen cannot count it twice. */
export function record(round: string, tag: string | null, name: string, result: Rival['last']) {
  const v = read();
  if (!tag || tag === myTag() || v.counted === round) return;
  const r = v.rivals.find((x) => x.tag === tag) ?? { tag, name, won: 0, lost: 0, drawn: 0, last: result, at: 0 };
  r.name = name;
  r.last = result;
  r.at = Date.now();
  if (result === 'win') r.won++;
  else if (result === 'lose') r.lost++;
  else r.drawn++;
  write({ counted: round, rivals: [r, ...v.rivals.filter((x) => x !== r)].sort((a, b) => b.at - a.at).slice(0, KEEP) });
}

export const forgetRivals = () => write({ ...read(), rivals: [] });

/** A random id that lets friends' phones recognise this one next time. It says nothing about the player. */
export function myTag(): string | null {
  try {
    let tag = localStorage.getItem(TAG);
    if (!tag) localStorage.setItem(TAG, (tag = crypto.randomUUID()));
    return tag;
  } catch {
    return null;
  }
}
