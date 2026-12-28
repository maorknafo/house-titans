import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
import type { Box } from './geometry';

declare const __VISION__: string;
/** Low, because someone already followed may be blurred for a moment. The tracker asks more of anybody new. */
const MIN_SCORE = 0.28;
/** Size of the unpacked model, for the progress display only. */
const MODEL_BYTES = 7_254_339;
export type Delegate = 'GPU' | 'CPU';
type Frame = ImageBitmap | HTMLCanvasElement;

/** Downloads the model while reporting how much has arrived, from 0 to 1. */
async function download(url: string, onPart: (part: number) => void): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Model: ${res.status}`);
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    parts.push(r.value);
    size += r.value.length;
    onPart(Math.min(1, size / MODEL_BYTES));
  }
  const model = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    model.set(p, at);
    at += p.length;
  }
  return model;
}

/** MediaPipe person detection. Runs in a worker, or on the page where workers are not supported. */
export class Engine {
  private constructor(private readonly task: ObjectDetector, readonly delegate: Delegate) {}
  private stamp = 0;

  static async create(base: string, blank: () => Frame, onPart: (part: number) => void, first: Delegate = 'GPU'): Promise<Engine> {
    const [files, model] = await Promise.all([
      FilesetResolver.forVisionTasks(`${base}wasm/${__VISION__}`),
      download(`${base}models/efficientdet_lite0_float16.tflite`, onPart),
    ]);
    const make = async (delegate: Delegate) => {
      const task = await ObjectDetector.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: model.slice(), delegate },
        runningMode: 'VIDEO',
        scoreThreshold: MIN_SCORE,
        categoryAllowlist: ['person'],
        maxResults: 6,
      });
      const engine = new Engine(task, delegate);
      try {
        // Warm up: the first inference is slow and reveals unsupported GPUs.
        engine.detect(blank());
      } catch (e) {
        task.close();
        throw e;
      }
      return engine;
    };
    try {
      return await make(first);
    } catch (e) {
      console.warn('GPU detection unavailable, using CPU', e);
      return make('CPU');
    }
  }

  /** Boxes in frame pixels. */
  detect(frame: Frame): Box[] {
    // MediaPipe requires strictly increasing timestamps.
    this.stamp = Math.max(this.stamp + 1, performance.now());
    return this.task.detectForVideo(frame, this.stamp).detections.flatMap(({ boundingBox: b, categories }) =>
      b ? [{ x: b.originX, y: b.originY, w: b.width, h: b.height, score: categories[0]?.score ?? 0 }] : [],
    );
  }
}
