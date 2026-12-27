import type { WeaponId } from './weapons/models';

// Every sound is synthesised from layers, so nothing has to download.
type Ctx = BaseAudioContext;
let ctx: Ctx | null = null;
let master: GainNode | null = null;
let muted = false;
export const LEVEL = 0.72;
let mixed: AudioNode;
let dry: AudioNode;
let room: AudioNode;
let bed: GainNode;
let noiseBuf: AudioBuffer;
let crackleBuf: AudioBuffer;
/** Extra start offset, used only when sounds are rendered offline for checking. */
let shift = 0;
export const setShift = (s: number) => (shift = s);

export const soundState = () => ctx?.state ?? 'off';

/** Builds the mix: saturation, compression and a short room echo. */
export function attach(c: Ctx) {
  ctx = c;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 5;
  comp.attack.value = 0.002;
  comp.release.value = 0.12;
  const drive = c.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) curve[i] = Math.tanh(((i / 511.5) - 1) * 1.7) / Math.tanh(1.7);
  drive.curve = curve;
  const out = c.createGain();
  out.gain.value = muted ? 0 : LEVEL;
  master = out;
  mixed = comp;
  drive.connect(comp).connect(out).connect(c.destination);
  const mix = c.createGain();
  mix.connect(drive);
  dry = bed = mix;

  const rate = c.sampleRate;
  const buffer = (seconds: number, fill: (i: number, n: number, ch: number) => number, channels = 1) => {
    const b = c.createBuffer(channels, Math.floor(rate * seconds), rate);
    for (let ch = 0; ch < channels; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] = fill(i, d.length, ch);
    }
    return b;
  };
  noiseBuf = buffer(2, () => Math.random() * 2 - 1);
  let burst = 0;
  crackleBuf = buffer(1.5, () => {
    if (Math.random() < 0.0022) burst = 1;
    burst *= 0.982;
    return (Math.random() * 2 - 1) * burst;
  });
  const echo = c.createConvolver();
  echo.buffer = buffer(1.3, (i, n) => (Math.random() * 2 - 1) * (1 - i / n) ** 3.4 * (i < rate * 0.012 ? 0 : 1), 2);
  const send = c.createGain();
  const wet = c.createGain();
  wet.gain.value = 0.5;
  send.connect(echo).connect(wet).connect(drive);
  room = send;
}

export function setMuted(m: boolean) {
  muted = m;
  if (master) master.gain.value = m ? 0 : LEVEL;
}

/** Must run inside a tap: iPhone unlocks audio only there. */
export function unlockSound() {
  try {
    // Lets game sound play even when the iPhone silent switch is on, where supported.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    if (!ctx) attach(new AudioContext({ latencyHint: 'interactive' }));
    resumeSound();
  } catch (e) {
    console.warn('Sound unavailable', e);
  }
}

export const resumeSound = () => {
  if (ctx && 'resume' in ctx) void (ctx as AudioContext).resume().catch(() => {});
};

/**
 * Copies the game's sound, before the mute switch, for a clip. Times are on the sound clock;
 * `offsetMs` turns them into the page's clock. Returns a way to stop.
 */
export async function tapSound(onBlock: (rate: number, offsetMs: number, at: number, l: Float32Array, r: Float32Array) => void): Promise<() => void> {
  const c = ctx as AudioContext | null;
  if (!c?.audioWorklet) throw new Error('No sound to record');
  // Loading the same file twice is harmless: the browser keeps the first one.
  await c.audioWorklet.addModule('./tap.js');
  const node = new AudioWorkletNode(c, 'tap', { channelCount: 2, channelCountMode: 'explicit' });
  node.port.onmessage = ({ data }) => onBlock(c.sampleRate, performance.now() - c.currentTime * 1000, data.at, data.l, data.r);
  const from = mixed;
  from.connect(node);
  // Its output is silent; the connection keeps it running on every browser.
  node.connect(c.destination);
  return () => {
    node.port.onmessage = null;
    node.port.postMessage('stop');
    from.disconnect(node);
    node.disconnect();
  };
}

/** Lowers the game sounds while the announcer talks. */
export function duck(on: boolean) {
  if (ctx) bed.gain.setTargetAtTime(on ? 0.4 : 1, ctx.currentTime, on ? 0.04 : 0.15);
}

interface Voice { gain: number; at?: number; attack?: number; echo?: number }

function amp(v: Voice, seconds: number) {
  const t = ctx!.currentTime + shift + (v.at ?? 0);
  const g = ctx!.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v.gain, t + (v.attack ?? 0.002));
  g.gain.exponentialRampToValueAtTime(0.0001, t + (v.attack ?? 0.002) + seconds);
  g.connect(dry);
  if (v.echo) {
    const s = ctx!.createGain();
    s.gain.value = v.echo;
    g.connect(s).connect(room);
  }
  return { g, t, end: t + seconds + (v.attack ?? 0.002) + 0.02 };
}

const live = () => ctx && (ctx.state === 'running' || 'startRendering' in ctx);

function osc(type: OscillatorType, from: number, to: number, seconds: number, v: Voice, fm?: { ratio: number; depth: number }) {
  if (!live()) return;
  const { g, t, end } = amp(v, seconds);
  const o = ctx!.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(18, to), t + seconds);
  if (fm) {
    const m = ctx!.createOscillator();
    const d = ctx!.createGain();
    m.frequency.setValueAtTime(from * fm.ratio, t);
    m.frequency.exponentialRampToValueAtTime(Math.max(18, to * fm.ratio), t + seconds);
    d.gain.setValueAtTime(from * fm.depth, t);
    d.gain.exponentialRampToValueAtTime(1, t + seconds);
    m.connect(d).connect(o.frequency);
    m.start(t);
    m.stop(end);
  }
  o.connect(g);
  o.start(t);
  o.stop(end);
}

function noise(type: BiquadFilterType, from: number, to: number, seconds: number, v: Voice, q = 0.9, source = noiseBuf) {
  if (!live()) return;
  const { g, t, end } = amp(v, seconds);
  const n = ctx!.createBufferSource();
  n.buffer = source;
  n.loop = true;
  const f = ctx!.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + seconds);
  n.connect(f).connect(g);
  n.start(t, Math.random());
  n.stop(end);
}

/** Struck metal: partials that do not form a chord. */
const metal = (base: number, seconds: number, v: Voice) =>
  [1, 1.483, 1.932, 2.546, 3.391].forEach((r, i) => osc('sine', base * r, base * r * 0.996, seconds / (1 + i * 0.45), { ...v, gain: v.gain / (1 + i * 0.6) }));

const clank = (at: number, pitch: number, gain: number) => {
  noise('bandpass', 2600 * pitch, 1500 * pitch, 0.045, { gain: gain * 1.4, at, echo: 0.15 }, 1.6);
  metal(620 * pitch, 0.09, { gain: gain * 0.4, at });
  osc('sine', 190 * pitch, 80, 0.05, { gain, at });
};

const fire: Record<WeaponId, (d: number) => void> = {
  // Tight and snappy.
  pulse(d) {
    noise('highpass', 5200, 2600, 0.028, { gain: 0.5 });
    osc('sawtooth', 2300 * d, 150, 0.13, { gain: 0.26, echo: 0.3 }, { ratio: 1.51, depth: 1.3 });
    osc('square', 940 * d, 95, 0.1, { gain: 0.13 });
    osc('sine', 210, 44, 0.16, { gain: 0.8 });
    noise('bandpass', 3400, 500, 0.24, { gain: 0.2, echo: 0.5 });
    clank(0.085, 1.5, 0.07);
  },
  // Heavy, wet and round.
  plasma(d) {
    noise('lowpass', 2600, 130, 0.42, { gain: 0.62, echo: 0.5 }, 2.2);
    osc('sine', 150 * d, 27, 0.55, { gain: 1 });
    osc('sawtooth', 330 * d, 48, 0.36, { gain: 0.28, echo: 0.35 }, { ratio: 0.51, depth: 2.4 });
    osc('triangle', 720 * d, 110, 0.3, { gain: 0.2, at: 0.015 }, { ratio: 0.07, depth: 0.5 });
    clank(0.16, 0.7, 0.13);
  },
  // The Titan's cannon: a blast you feel, then the shell casing.
  siege(d) {
    noise('lowpass', 3600, 70, 0.75, { gain: 0.95, attack: 0.0008, echo: 0.7 }, 1.8);
    osc('sine', 118 * d, 21, 0.95, { gain: 1 });
    osc('sawtooth', 210 * d, 30, 0.5, { gain: 0.42, echo: 0.4 }, { ratio: 1.41, depth: 2.6 });
    noise('highpass', 1500, 700, 0.06, { gain: 0.8 });
    metal(240, 0.7, { gain: 0.13, at: 0.32, echo: 0.5 });
    clank(0.55, 0.5, 0.2);
  },
  // Supersonic crack, then ringing rails and stray current.
  rail(d) {
    noise('highpass', 1700, 5200, 0.05, { gain: 0.95, attack: 0.0008, echo: 0.7 });
    osc('sawtooth', 3900 * d, 70, 0.1, { gain: 0.36 }, { ratio: 2.03, depth: 0.9 });
    osc('sine', 250, 34, 0.32, { gain: 0.95 });
    metal(1340 * d, 0.6, { gain: 0.1, echo: 0.6 });
    noise('highpass', 2600, 1700, 0.4, { gain: 0.42, at: 0.05, echo: 0.3 }, 0.8, crackleBuf);
    clank(0.12, 1, 0.1);
  },
};

/** Plays something as if it came from elsewhere in the house: quieter with distance, and from its side. */
export function from(volume: number, side: number, play: () => void) {
  if (!ctx || volume < 0.02) return;
  const was = [dry, room];
  const [near, echo] = was.map((to, i) => {
    const g = ctx!.createGain();
    // Far sounds keep more of their echo.
    g.gain.value = i ? Math.sqrt(volume) : volume;
    const pan = ctx!.createStereoPanner();
    pan.pan.value = side * (i ? 0.4 : 0.85);
    g.connect(pan).connect(to);
    return g;
  });
  [dry, room] = [near, echo];
  try {
    play();
  } finally {
    [dry, room] = was;
  }
}

export const sfx = {
  /** Interface: a relay click, a hatch sliding, and the heavy door for Play. */
  tap() {
    if (!ctx) return;
    noise('bandpass', 3200, 1900, 0.028, { gain: 0.22 }, 1.4);
    osc('sine', 420, 260, 0.05, { gain: 0.1 });
  },
  /** A shoe on wood, or on kitchen tiles. */
  step(tiles: boolean) {
    if (!ctx) return;
    const k = 0.9 + Math.random() * 0.2;
    noise('lowpass', (tiles ? 1500 : 620) * k, 120, 0.075, { gain: tiles ? 0.13 : 0.2, echo: tiles ? 0.25 : 0.12 });
    osc('sine', 105 * k, 52, 0.07, { gain: 0.16 });
    noise('bandpass', (tiles ? 3300 : 1300) * k, 700, 0.03, { gain: 0.045, at: 0.055, echo: 0.1 });
  },
  /** Someone falls to the floor. */
  thud() {
    if (!ctx) return;
    osc('sine', 88, 34, 0.24, { gain: 0.75, echo: 0.2 });
    noise('lowpass', 700, 90, 0.2, { gain: 0.5, echo: 0.3 });
    noise('lowpass', 420, 80, 0.16, { gain: 0.3, at: 0.13, echo: 0.2 });
  },
  clatter() {
    if (!ctx) return;
    noise('bandpass', 1700, 500, 0.05, { gain: 0.35, echo: 0.4 });
    metal(310, 0.2, { gain: 0.16, echo: 0.5 });
    metal(470, 0.12, { gain: 0.08, at: 0.07, echo: 0.4 });
  },
  /** A shot burns into a wall or a piece of furniture. */
  strike() {
    if (!ctx) return;
    noise('bandpass', 2400, 420, 0.07, { gain: 0.55, echo: 0.4 });
    noise('highpass', 5200, 3000, 0.32, { gain: 0.09, attack: 0.02 });
    osc('sine', 190, 60, 0.09, { gain: 0.3 });
  },
  /** One passes close by. */
  whizz() {
    if (!ctx) return;
    noise('bandpass', 4200, 900, 0.16, { gain: 0.5, attack: 0.03, echo: 0.3 }, 5);
    osc('sawtooth', 1500, 260, 0.15, { gain: 0.07, echo: 0.4 });
  },
  slide() {
    if (!ctx) return;
    noise('bandpass', 500, 1500, 0.17, { gain: 0.13, echo: 0.2 }, 0.9);
    metal(380, 0.12, { gain: 0.07, at: 0.15 });
  },
  launch() {
    if (!ctx) return;
    osc('sine', 96, 34, 0.5, { gain: 0.6, echo: 0.3 });
    noise('lowpass', 900, 120, 0.4, { gain: 0.35, echo: 0.4 }, 0.8);
    metal(210, 0.5, { gain: 0.16, echo: 0.5 });
  },
  giant() {
    if (!ctx) return;
    osc('sawtooth', 62, 41, 0.9, { gain: 0.16, echo: 0.6 });
    osc('sine', 124, 52, 0.7, { gain: 0.3, echo: 0.4 });
    metal(150, 0.6, { gain: 0.09, at: 0.08, echo: 0.6 });
  },
  fire: (id: WeaponId) => fire[id](0.95 + Math.random() * 0.1),
  /** Quiet cue that the weapon has recharged. */
  ready(id: WeaponId) {
    if (id === 'pulse') return clank(0, 1.9, 0.045);
    if (id === 'plasma') return osc('triangle', 170, 340, 0.13, { gain: 0.09, attack: 0.05 }, { ratio: 0.5, depth: 0.6 });
    if (id === 'siege') return clank(0, 0.55, 0.22);
    noise('highpass', 3000, 3600, 0.13, { gain: 0.12 }, 0.8, crackleBuf);
    osc('sine', 1650, 2100, 0.1, { gain: 0.028, attack: 0.04 });
  },
  equip(id: WeaponId) {
    const p = { pulse: 1.35, plasma: 0.65, rail: 1, siege: 0.42 }[id];
    noise('bandpass', 500, 1500, 0.14, { gain: 0.12, attack: 0.07 });
    clank(0.17, p, 0.2);
    clank(0.29, p * 1.25, 0.24);
    osc('sawtooth', 90 * p, 420 * p, 0.3, { gain: 0.05, at: 0.24, attack: 0.16, echo: 0.3 });
  },
  overheat() {
    noise('bandpass', 5200, 2300, 0.95, { gain: 0.24, attack: 0.05, echo: 0.3 }, 0.6);
    [0, 0.13, 0.26].forEach((at) => osc('square', 880, 860, 0.06, { gain: 0.055, at }));
  },
  /** Energy shield struck; each hit in a streak rings higher. */
  impact(streak: number, id: WeaponId) {
    const k = 2 ** (Math.min(streak - 1, 7) / 12);
    const heavy = id === 'siege' ? 1.5 : id === 'plasma' ? 1.25 : 1;
    // Hit confirmation: short, dry and always audible over the shot.
    osc('square', 1900 * k, 1880 * k, 0.03, { gain: 0.16 });
    osc('sine', 2850 * k, 2840 * k, 0.07, { gain: 0.2, at: 0.022 });
    noise('highpass', 6500, 2700, 0.14, { gain: 0.3 * heavy });
    metal(960 * k, 0.42, { gain: 0.11, echo: 0.5 });
    osc('sine', 170, 42, 0.2, { gain: 0.65 * heavy });
    osc('sawtooth', 640 * k, 170, 0.24, { gain: 0.08, echo: 0.4 }, { ratio: 3.02, depth: 0.7 });
  },
  shieldBreak() {
    noise('highpass', 900, 3200, 0.07, { gain: 1, attack: 0.0008, echo: 0.6 });
    noise('lowpass', 1900, 70, 0.6, { gain: 0.8, echo: 0.5 }, 1.4);
    osc('sine', 125, 24, 0.75, { gain: 1 });
    osc('sawtooth', 300, 34, 0.36, { gain: 0.3 }, { ratio: 1.41, depth: 2 });
    for (let i = 0; i < 13; i++) metal(1300 + Math.random() * 2900, 0.16 + Math.random() * 0.3, { gain: 0.035 + Math.random() * 0.04, at: 0.05 + Math.random() ** 1.6 * 0.75, echo: 0.5 });
  },
  eliminate() {
    osc('sine', 105, 20, 1.5, { gain: 1, at: 0.04 });
    noise('lowpass', 3200, 60, 1.3, { gain: 0.55, at: 0.04, echo: 0.8 }, 1.8);
    // The figure breaks into data, rising away.
    for (let i = 0; i < 16; i++) osc('square', 380 * 2 ** (((i * 5) % 24) / 12), 420 * 2 ** (((i * 5) % 24) / 12), 0.05, { gain: 0.045 * (1 - i / 18), at: 0.18 + i * 0.047, echo: 0.6 });
    [196, 293.7, 392, 587.3].forEach((f) => osc('sawtooth', f, f * 1.004, 1.05, { gain: 0.055, at: 0.34, attack: 0.03, echo: 0.6 }));
  },
  miss: () => noise('bandpass', 1300, 260, 0.13, { gain: 0.14, echo: 0.3 }),
  hurt() {
    osc('sine', 135, 28, 0.5, { gain: 1 });
    noise('lowpass', 2300, 110, 0.36, { gain: 0.65, echo: 0.3 }, 1.6);
    osc('sawtooth', 430, 52, 0.3, { gain: 0.3 }, { ratio: 1.41, depth: 1.8 });
    noise('highpass', 2000, 1400, 0.42, { gain: 0.4, at: 0.04 }, 0.8, crackleBuf);
    // Ears ringing.
    osc('sine', 3300, 3150, 0.7, { gain: 0.03, at: 0.08 });
  },
  /** The hit that opens every announcement. */
  herald() {
    osc('sine', 150, 38, 0.8, { gain: 0.7, echo: 0.6 });
    [98, 146.8, 196].forEach((f) => osc('sawtooth', f, f * 0.995, 0.7, { gain: 0.08, attack: 0.01, echo: 0.7 }));
    noise('lowpass', 1400, 90, 0.5, { gain: 0.3, echo: 0.5 }, 1.2);
  },
  /** A station opened somewhere in the house. */
  station() {
    [523.3, 784].forEach((f, i) => osc('triangle', f, f, 0.5, { gain: 0.16, at: i * 0.14, echo: 0.7 }));
  },
  claim() {
    [523.3, 659.3, 784, 1046.5].forEach((f, i) => osc('triangle', f, f, 0.32, { gain: 0.17, at: i * 0.07, echo: 0.5 }));
    noise('bandpass', 900, 4200, 0.35, { gain: 0.14, echo: 0.4 });
    osc('sine', 130, 390, 0.4, { gain: 0.35 });
  },
  lava() {
    noise('lowpass', 160, 620, 2, { gain: 0.8, attack: 0.5, echo: 0.4 }, 1.2);
    osc('sawtooth', 48, 72, 1.8, { gain: 0.3, attack: 0.3, echo: 0.4 }, { ratio: 0.51, depth: 1.8 });
    [0, 0.35, 0.7].forEach((at) => osc('square', 311, 306, 0.22, { gain: 0.09, at, echo: 0.4 }));
  },
  /** The power dies, then night vision switches on. */
  blackout() {
    osc('sawtooth', 220, 24, 1.1, { gain: 0.32, echo: 0.5 });
    clank(0, 0.6, 0.3);
    osc('sine', 2400, 5200, 0.45, { gain: 0.05, at: 1, attack: 0.1 });
  },
  beep() {
    osc('sine', 620, 610, 0.13, { gain: 0.26, echo: 0.4 });
    osc('square', 1240, 1230, 0.05, { gain: 0.045 });
  },
  /** Back in the fight. */
  /** A power, by what it does. */
  power(kind: string) {
    if (kind === 'gold') return this.claim();
    const base = { health: 392, double: 220, shield: 294, fast: 494 }[kind] ?? 392;
    [1, 1.26, 1.5, 2].forEach((k, i) => osc(kind === 'double' ? 'sawtooth' : 'triangle', base * k, base * k * (kind === 'fast' ? 1.12 : 1), 0.2, { gain: kind === 'double' ? 0.08 : 0.16, at: i * 0.05, echo: 0.4 }));
    noise('bandpass', 700, 3800, 0.28, { gain: 0.12, echo: 0.3 });
  },
  /** Somebody else took one. */
  taken() {
    osc('triangle', 660, 990, 0.16, { gain: 0.1, echo: 0.3 });
  },
  back() {
    osc('sine', 180, 720, 0.4, { gain: 0.3, echo: 0.4 });
    noise('bandpass', 600, 3600, 0.35, { gain: 0.16, echo: 0.4 });
  },
  over(kind: 'win' | 'lose' | 'draw') {
    const notes = kind === 'win' ? [196, 246.9, 293.7, 392, 587.3] : kind === 'lose' ? [220, 207.7, 174.6, 130.8] : [196, 220, 196];
    osc('sine', 110, 28, 1.1, { gain: 0.9, echo: 0.4 });
    notes.forEach((f, i) => {
      osc('sawtooth', f, f * 1.004, 0.9, { gain: 0.1, at: 0.12 + i * 0.13, attack: 0.01, echo: 0.6 });
      osc('sawtooth', f / 2, f / 2, 0.9, { gain: 0.07, at: 0.12 + i * 0.13, attack: 0.01, echo: 0.5 });
    });
  },
  go() {
    [146.8, 220, 293.7, 440].forEach((f) => osc('sawtooth', f, f * 1.006, 0.8, { gain: 0.09, attack: 0.008, echo: 0.6 }));
    osc('sine', 120, 30, 0.7, { gain: 0.9 });
    noise('bandpass', 700, 4200, 0.4, { gain: 0.16, echo: 0.6 });
  },
};
