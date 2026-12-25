// All sounds are synthesised, so nothing has to download.
let ctx: AudioContext | null = null;
let out: AudioNode;
let noise: AudioBuffer;

export const soundState = () => ctx?.state ?? 'off';

/** Must run inside a tap: iPhone unlocks audio only there. */
export function unlockSound() {
  try {
    // Lets game sound play even when the iPhone silent switch is on, where supported.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    if (!ctx) {
      ctx = new AudioContext();
      const limiter = ctx.createDynamicsCompressor();
      limiter.connect(ctx.destination);
      out = limiter;
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    resumeSound();
  } catch (e) {
    console.warn('Sound unavailable', e);
  }
}

export const resumeSound = () => void ctx?.resume().catch(() => {});

function envelope(gain: number, seconds: number, delay: number) {
  const g = ctx!.createGain();
  const t = ctx!.currentTime + delay;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + seconds);
  g.connect(out);
  return { g, t };
}

function tone(from: number, to: number, seconds: number, type: OscillatorType, gain: number, delay = 0) {
  if (ctx?.state !== 'running') return;
  const { g, t } = envelope(gain, seconds, delay);
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + seconds);
  o.connect(g);
  o.start(t);
  o.stop(t + seconds);
}

function hiss(freq: number, to: number, seconds: number, gain: number, type: BiquadFilterType, delay = 0) {
  if (ctx?.state !== 'running') return;
  const { g, t } = envelope(gain, seconds, delay);
  const n = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  n.buffer = noise;
  f.type = type;
  f.Q.value = 1.2;
  f.frequency.setValueAtTime(freq, t);
  f.frequency.exponentialRampToValueAtTime(to, t + seconds);
  n.connect(f).connect(g);
  n.start(t, Math.random() * 0.4);
  n.stop(t + seconds);
}

export const sfx = {
  fire() {
    tone(1700, 130, 0.17, 'sawtooth', 0.22);
    tone(240, 50, 0.14, 'sine', 0.5);
    hiss(5200, 700, 0.12, 0.3, 'bandpass');
  },
  /** Shield shatter; each hit in a streak rings higher. */
  impact(streak: number) {
    const k = 2 ** (Math.min(streak - 1, 7) / 12);
    hiss(7000, 2400, 0.3, 0.4, 'highpass');
    tone(150, 45, 0.22, 'sine', 0.7);
    tone(880 * k, 880 * k, 0.1, 'square', 0.1, 0.04);
    tone(1320 * k, 1320 * k, 0.22, 'square', 0.1, 0.11);
  },
  fizzle: () => hiss(1400, 300, 0.12, 0.12, 'bandpass'),
  hurt() {
    tone(120, 32, 0.45, 'sine', 0.95);
    tone(420, 60, 0.28, 'sawtooth', 0.28);
    hiss(1800, 120, 0.35, 0.5, 'lowpass');
  },
  beep: () => tone(520, 520, 0.12, 'square', 0.14),
  go() {
    [392, 587, 784].forEach((f) => tone(f, f * 1.01, 0.6, 'sawtooth', 0.1));
    tone(90, 40, 0.5, 'sine', 0.7);
  },
};
