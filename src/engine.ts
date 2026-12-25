import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
import type { Box } from './geometry';

const MIN_SCORE = 0.5;
export type Delegate = 'GPU' | 'CPU';
type Frame = ImageBitmap | HTMLCanvasElement;

/** MediaPipe person detection. Runs in a worker, or on the page where workers are not supported. */
export class Engine {
  private constructor(private readonly task: ObjectDetector, readonly delegate: Delegate) {}
  private stamp = 0;

  static async create(base: string, blank: () => Frame): Promise<Engine> {
    const files = await FilesetResolver.forVisionTasks(`${base}wasm`);
    const make = async (delegate: Delegate) => {
      const task = await ObjectDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${base}models/efficientdet_lite0_float16.tflite`, delegate },
        runningMode: 'VIDEO',
        scoreThreshold: MIN_SCORE,
        categoryAllowlist: ['person'],
        maxResults: 5,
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
      return await make('GPU');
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
