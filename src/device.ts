// Browser capabilities: camera, motion, vibration, wake lock.
import { prefs } from './prefs';
import { unlockSound } from './sound';

type Permissioned = { requestPermission?: () => Promise<'granted' | 'denied'> };

let wakeLock: WakeLockSentinel | null = null;
export const status = { motion: 'no', wake: 'no', vibrate: 'vibrate' in navigator ? 'yes' : 'no' };

/** Must be called synchronously inside a tap: iPhone only shows the motion prompt and unlocks sound there. */
export function unlockFromTap(): Promise<void> {
  unlockSound();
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

/** Vibration is a bonus: iPhone browsers do not support it. */
export const buzz = (pattern: number[]) => void (prefs.vibrate && navigator.vibrate?.(pattern));
