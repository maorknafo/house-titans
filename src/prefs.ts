// Player choices, kept on this phone.
const STORE = 'house-titans-prefs';
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

export const prefs = { sound: true, announcer: true, captions: true, vibrate: true, lessFlash: calm, lessShake: calm, stats: false };
export type Pref = keyof typeof prefs;

try {
  const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, unknown>;
  for (const k of Object.keys(prefs) as Pref[]) if (typeof saved[k] === 'boolean') prefs[k] = saved[k];
} catch { /* storage unavailable */ }

export function setPref(key: Pref, on: boolean) {
  prefs[key] = on;
  try {
    localStorage.setItem(STORE, JSON.stringify(prefs));
  } catch { /* storage unavailable */ }
}
