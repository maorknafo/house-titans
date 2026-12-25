// All player-facing text, in both languages.
const he = {
  play: 'שחק', join: 'הצטרפות', skip: 'דילוג', pilot: 'השם שלך', namePh: 'כינוי', weapon: 'נשק', rival: 'יריב',
  noRival: 'עוד אין', langSwitch: 'Switch to English', mute: 'השתקה', unmute: 'הפעלת צליל', close: 'סגירה', loading: 'פותחים את ההאנגר',
  joinTitle: 'מצטרפים לחבר', joinHint: 'מקלידים את הקוד שמופיע אצל מי שפתח את החדר, או סורקים את ה‑QR במצלמה של הטלפון.', code: 'קוד חדר', weaponTitle: 'הנשק שלך',
  weaponHint: 'לכל הנשקים אותו כוח. בוחרים לפי הסגנון.', take: 'זה שלי',
  pulse: 'בלסטר פולס', plasma: 'תותח פלזמה', rail: 'רובה מסילה', guest: 'שחקן',
  connecting: 'מתחבר…', leave: 'יציאה', roomCode: 'קוד החדר', qr: 'קוד QR להצטרפות לחדר', invite: 'שליחת הזמנה', copied: 'הקישור הועתק',
  inviteText: 'בואו לקרב! קוד החדר: {0}',
  rule1: 'הולכים, לא רצים. מפנים את הרצפה ומתרחקים ממדרגות.', rule2: 'כל מי שנראה במצלמה הסכים לשחק.', rule3: 'הווידאו מעובד רק בטלפון. לא מוקלט ולא נשלח.',
  start: 'התחלה', loadDetect: 'טוען את זיהוי השחקנים…', loadFail: 'הטעינה נכשלה. לחיצה על התחלה תנסה שוב.', openCam: 'פותח מצלמה…', loadLast: 'מסיים לטעון את הזיהוי…',
  waiting: 'מחכים לחבר…', offline: 'מנותק', ready: 'מוכן', thisPhone: 'זה הטלפון שלך', inRoom: 'בחדר',
  fire: 'ירי', data: 'נתונים', reconnecting: 'מתחבר מחדש…', swap: 'החלפת נשק', imReady: 'מוכן לקרב', notReady: 'עוד רגע, לא מוכן',
  waitFor: 'מחכים ל{0}', waitJoin: 'מחכים שחבר יצטרף', camCheck: 'בדיקת מצלמה', bothReady: 'הקרב יתחיל כששני השחקנים מוכנים.', aimFriend: 'מכוונים לחבר. כשהכוונת כתומה, הזיהוי עובד.',
  go: 'קרב!', foeLeft: 'היריב יצא מהחדר', hit: 'פגיעה!', streak: 'רצף ×{0}', miss: 'החטאה', notCounted: 'לא נספר', noLink: 'אין חיבור, לא נספר', hurt: 'נפגעת!',
  back: 'חזרה לחדר', codeShort: 'מקלידים את 4 התווים של קוד החדר.',
  not_found: 'לא נמצא חדר עם הקוד הזה.', full: 'החדר מלא, או שהקרב כבר התחיל.', busy: 'יש עומס כרגע. מנסים שוב בעוד כמה דקות.', gone: 'המקום שלך בחדר פג. מצטרפים מחדש.', network: 'אין חיבור לשרת. בודקים את האינטרנט ומנסים שוב.',
  camDenied: 'אין גישה למצלמה', camDeniedText: 'באייפון: הגדרות, אפליקציות, Safari, מצלמה, ולבחור ״אפשר״. באנדרואיד: לוחצים על הסמל שליד הכתובת, הרשאות, מצלמה. אם הקישור נפתח בתוך אפליקציה אחרת, פותחים אותו ב‑Safari או ב‑Chrome.',
  camNone: 'לא נמצאה מצלמה', camNoneText: 'צריך לפתוח את המשחק בטלפון עם מצלמה אחורית.', camUsed: 'המצלמה תפוסה', camUsedText: 'סוגרים אפליקציות אחרות שמשתמשות במצלמה ומנסים שוב.',
  camUnsupported: 'הדפדפן לא מאפשר מצלמה', camUnsupportedText: 'פותחים את הקישור ב‑Safari באייפון או ב‑Chrome באנדרואיד.', oops: 'משהו השתבש', oopsText: 'בודקים את החיבור לאינטרנט ומנסים שוב.',
};
export type Key = keyof typeof he;
const en: Record<Key, string> = {
  play: 'PLAY', join: 'Join', skip: 'Skip', pilot: 'Your name', namePh: 'Nickname', weapon: 'Weapon', rival: 'Rival',
  noRival: 'None yet', langSwitch: 'מעבר לעברית', mute: 'Mute', unmute: 'Turn sound on', close: 'Close', loading: 'Opening the hangar',
  joinTitle: 'Join a friend', joinHint: 'Type the code shown on the phone that opened the room, or scan its QR with your phone camera.', code: 'Room code', weaponTitle: 'Your weapon',
  weaponHint: 'Every weapon hits equally hard. Pick the one you like.', take: 'Take it',
  pulse: 'Pulse blaster', plasma: 'Plasma cannon', rail: 'Rail rifle', guest: 'Player',
  connecting: 'Connecting…', leave: 'Leave', roomCode: 'Room code', qr: 'QR code to join the room', invite: 'Send invite', copied: 'Link copied',
  inviteText: 'Come and fight! Room code: {0}',
  rule1: 'Walk, never run. Clear the floor and stay away from stairs.', rule2: 'Everyone the camera sees has agreed to play.', rule3: 'Video is processed on this phone only. Never recorded or sent.',
  start: 'Start', loadDetect: 'Loading player detection…', loadFail: 'Loading failed. Tap Start to try again.', openCam: 'Opening camera…', loadLast: 'Finishing detection…',
  waiting: 'Waiting for a friend…', offline: 'Offline', ready: 'Ready', thisPhone: 'This phone', inRoom: 'In the room',
  fire: 'Fire', data: 'Stats', reconnecting: 'Reconnecting…', swap: 'Switch weapon', imReady: 'Ready to fight', notReady: 'Wait, not ready',
  waitFor: 'Waiting for {0}', waitJoin: 'Waiting for a friend to join', camCheck: 'Camera check', bothReady: 'The fight starts when both players are ready.', aimFriend: 'Aim at your friend. An orange crosshair means they are detected.',
  go: 'Fight!', foeLeft: 'Your rival left', hit: 'Hit!', streak: 'Streak ×{0}', miss: 'Miss', notCounted: 'Not counted', noLink: 'Offline, not counted', hurt: "You're hit!",
  back: 'Back to the room', codeShort: 'Type all 4 characters of the room code.',
  not_found: 'No room has that code.', full: 'The room is full or already fighting.', busy: 'Too many rooms right now. Try again in a few minutes.', gone: 'Your seat expired. Join again.', network: "Can't reach the server. Check your internet and try again.",
  camDenied: 'No camera access', camDeniedText: 'iPhone: Settings, Apps, Safari, Camera, choose Allow. Android: tap the icon beside the address, Permissions, Camera. If the link opened inside another app, open it in Safari or Chrome.',
  camNone: 'No camera found', camNoneText: 'Open the game on a phone with a rear camera.', camUsed: 'Camera is busy', camUsedText: 'Close other apps that use the camera and try again.',
  camUnsupported: "This browser can't use the camera", camUnsupportedText: 'Open the link in Safari on iPhone or Chrome on Android.', oops: 'Something went wrong', oopsText: 'Check your internet connection and try again.',
};

export type Lang = 'he' | 'en';
const STORE = 'house-titans-lang';
let current: Lang = 'he';

export const lang = () => current;
export const t = (key: Key, ...args: (string | number)[]) =>
  (current === 'he' ? he : en)[key].replace(/\{(\d)\}/g, (_, i: string) => String(args[+i] ?? ''));

/** Fills every element marked data-t (text), data-label (aria-label) or data-ph (placeholder). */
export function setLang(next: Lang) {
  current = next;
  document.documentElement.lang = next;
  document.documentElement.dir = next === 'he' ? 'rtl' : 'ltr';
  document.querySelectorAll<HTMLElement>('[data-t]').forEach((e) => (e.textContent = t(e.dataset.t as Key)));
  document.querySelectorAll<HTMLElement>('[data-label]').forEach((e) => e.setAttribute('aria-label', t(e.dataset.label as Key)));
  document.querySelectorAll<HTMLInputElement>('[data-ph]').forEach((e) => (e.placeholder = t(e.dataset.ph as Key)));
  try {
    localStorage.setItem(STORE, next);
  } catch { /* storage unavailable */ }
}

/** Saved choice first, then the phone's language. */
export function firstLang(): Lang {
  try {
    const saved = localStorage.getItem(STORE);
    if (saved === 'he' || saved === 'en') return saved;
  } catch { /* storage unavailable */ }
  return /^(he|iw)/i.test(navigator.language) ? 'he' : 'en';
}
