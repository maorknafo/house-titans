// Browser capabilities: camera, motion, sound, vibration, wake lock.
type Permissioned = { requestPermission?: () => Promise<'granted' | 'denied'> };

let audio: AudioContext | null = null;
let wakeLock: WakeLockSentinel | null = null;
export const status = { motion: 'no', wake: 'no', sound: 'no', vibrate: 'vibrate' in navigator ? 'yes' : 'no' };

/** Must be called synchronously inside a tap: iPhone only shows the motion prompt and unlocks sound there. */
export function unlockFromTap(): Promise<void> {
  try {
    // Lets game sound play even when the iPhone silent switch is on, where supported.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    audio ??= new AudioContext();
    void audio.resume().then(() => (status.sound = audio!.state));
  } catch {
    status.sound = 'unavailable';
  }
  const ask = (api: unknown) => {
    const fn = (api as Permissioned | undefined)?.requestPermission;
    return fn ? fn.call(api).catch(() => 'denied' as const) : Promise.resolve('granted' as const);
  };
  const w = window as unknown as { DeviceOrientationEvent?: unknown; DeviceMotionEvent?: unknown };
  return Promise.all([ask(w.DeviceOrientationEvent), ask(w.DeviceMotionEvent)]).then((r) => {
    status.motion = r.includes('denied') ? 'denied' : 'waiting';
    if (status.motion !== 'waiting') return;
    const seen = (e: DeviceOrientationEvent) => {
      if (e.beta === null) return;
      status.motion = 'yes';
      window.removeEventListener('deviceorientation', seen);
    };
    window.addEventListener('deviceorientation', seen);
  });
}

export async function openCamera(video: HTMLVideoElement): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('No camera API', 'NotSupportedError');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  });
  video.srcObject = stream;
  try {
    await video.play();
  } catch (e) {
    closeCamera(video);
    throw e;
  }
  return stream;
}

export function closeCamera(video: HTMLVideoElement) {
  (video.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
}

export async function keepAwake() {
  if (!('wakeLock' in navigator)) return void (status.wake = 'unsupported');
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    status.wake = 'yes';
    wakeLock.addEventListener('release', () => (status.wake = 'released'));
  } catch {
    status.wake = 'refused';
  }
}

export function allowSleep() {
  void wakeLock?.release();
  wakeLock = null;
}

export function resumeAudio() {
  void audio?.resume().then(() => (status.sound = audio!.state)).catch(() => {});
}

function tone(from: number, to: number, seconds: number, type: OscillatorType, gain: number, delay = 0) {
  if (!audio || audio.state !== 'running') return;
  const t = audio.currentTime + delay;
  const osc = audio.createOscillator();
  const vol = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + seconds);
  vol.gain.setValueAtTime(gain, t);
  vol.gain.exponentialRampToValueAtTime(0.001, t + seconds);
  osc.connect(vol).connect(audio.destination);
  osc.start(t);
  osc.stop(t + seconds);
}

export function shotFeedback(hit: boolean) {
  tone(1400, 160, 0.16, 'sawtooth', 0.2);
  if (hit) {
    tone(700, 1500, 0.12, 'square', 0.16, 0.08);
    navigator.vibrate?.([30, 40, 60]);
  }
}
