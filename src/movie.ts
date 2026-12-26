// Turns footage or the results card into an MP4 file, entirely on this phone. Loaded only when needed.
import { AudioBufferSource, BufferTarget, canEncodeAudio, CanvasSource, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output } from 'mediabunny';
import { type Card, CARD_S, drawCard } from './card';
import type { Footage } from './clips';
import { LEVEL } from './sound';
import { H, W } from './scene';

const FPS = 30;
const AUDIO = { codec: 'aac', bitrate: 128_000 } as const;

const start = () => {
  const target = new BufferTarget();
  return { target, output: new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target }) };
};
const file = (target: BufferTarget) => new Blob([target.buffer!], { type: 'video/mp4' });

/** Lays the recorded blocks on the clip's timeline; missing ones stay silent. */
function mix(f: Footage): AudioBuffer | null {
  if (!f.sound?.blocks.length) return null;
  const { rate, blocks } = f.sound;
  const length = Math.round(((f.to - f.from) / 1000) * rate);
  const buffer = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: rate });
  // Blocks follow each other exactly, so only the first one needs the clock.
  let at = 0;
  let expected = 0;
  for (const b of blocks) {
    const place = Math.round(((b.at - f.from) / 1000) * rate);
    at = Math.abs(place - expected) > rate * 0.05 ? place : expected;
    expected = at + b.l.length;
    if (expected <= 0 || at >= length) continue;
    [b.l, b.r].forEach((data, ch) => {
      const part = data.subarray(Math.max(0, -at), Math.max(0, Math.min(data.length, length - at)));
      buffer.copyToChannel(part.map((x) => x * LEVEL) as Float32Array<ArrayBuffer>, ch, Math.max(0, at));
    });
  }
  return buffer;
}

export async function clipMovie(f: Footage): Promise<Blob> {
  const { target, output } = start();
  const pictures = new EncodedVideoPacketSource('avc');
  output.addVideoTrack(pictures);
  const sound = mix(f);
  let audio: AudioBufferSource | null = null;
  if (sound) {
    try {
      if (!(await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: sound.sampleRate, bitrate: AUDIO.bitrate }))) {
        (globalThis as Record<symbol, unknown>)[Symbol.for('@mediabunny/aac-encoder:workerUrl')] = new URL('./wasm/aac.worker.js', document.baseURI).href;
        (await import('@mediabunny/aac-encoder')).registerAacEncoder();
      }
      audio = new AudioBufferSource(AUDIO);
      output.addAudioTrack(audio);
    } catch (e) {
      console.warn('Clip without sound', e);
    }
  }
  await output.start();
  const base = f.video[0].timestamp / 1e6;
  for (const [i, chunk] of f.video.entries()) {
    const packet = EncodedPacket.fromEncodedChunk(chunk);
    const next = f.video[i + 1]?.timestamp ?? chunk.timestamp + 1e6 / FPS;
    await pictures.add(packet.clone({ timestamp: packet.timestamp - base, duration: (next - chunk.timestamp) / 1e6 }), i ? undefined : { decoderConfig: f.config });
  }
  pictures.close();
  if (audio) await audio.add(sound!);
  await output.finalize();
  return file(target);
}

export async function cardMovie(card: Card): Promise<Blob> {
  const { target, output } = start();
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d', { alpha: false })!;
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: 3_000_000 });
  output.addVideoTrack(source, { frameRate: FPS });
  await output.start();
  for (let i = 0; i < CARD_S * FPS; i++) {
    drawCard(g, i / FPS, card);
    await source.add(i / FPS, 1 / FPS);
  }
  source.close();
  await output.finalize();
  return file(target);
}
