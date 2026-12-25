import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
import { type Box, screenRegion, toVideo } from './geometry';

const MIN_SCORE = 0.5;
const INPUT_WIDTH = 384;

export type Delegate = 'GPU' | 'CPU';

/** On-device person detection. Frames are drawn to an in-memory canvas and overwritten; nothing is stored or sent. */
export class PersonDetector {
  delegate: Delegate = 'GPU';
  lastMs = 0;
  private task: ObjectDetector | null = null;
  private loading: Promise<void> | null = null;
  private readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d', { alpha: false })!;
  private lastStamp = 0;

  /** Safe to call repeatedly; a failed load can be retried. */
  load(): Promise<void> {
    return (this.loading ??= this.create().catch((e) => {
      this.loading = null;
      throw e;
    }));
  }

  private async create() {
    const base = new URL('.', document.baseURI).href;
    const files = await FilesetResolver.forVisionTasks(`${base}wasm`);
    const make = async (delegate: Delegate) => {
      const task = await ObjectDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${base}models/efficientdet_lite0_float16.tflite`, delegate },
        runningMode: 'VIDEO',
        scoreThreshold: MIN_SCORE,
        categoryAllowlist: ['person'],
        maxResults: 5,
      });
      // Warm up: the first inference is slow and reveals unsupported GPUs.
      this.canvas.width = this.canvas.height = 320;
      try {
        task.detectForVideo(this.canvas, this.stamp());
      } catch (e) {
        task.close();
        throw e;
      }
      this.task = task;
      this.delegate = delegate;
    };
    try {
      await make('GPU');
    } catch (e) {
      console.warn('GPU detection unavailable, using CPU', e);
      await make('CPU');
    }
  }

  /** MediaPipe requires strictly increasing timestamps. */
  private stamp() {
    return (this.lastStamp = Math.max(this.lastStamp + 1, performance.now()));
  }

  /** Detects people in the current video frame. Boxes are in screen pixels. */
  detect(video: HTMLVideoElement, vw: number, vh: number): Box[] {
    if (!this.task || video.readyState < 2 || !video.videoWidth) return [];
    const t0 = performance.now();
    const region = screenRegion(vw, vh);
    const src = toVideo(region, vw, vh, video.videoWidth, video.videoHeight);
    const height = Math.round((INPUT_WIDTH * region.h) / region.w);
    if (this.canvas.width !== INPUT_WIDTH || this.canvas.height !== height) {
      this.canvas.width = INPUT_WIDTH;
      this.canvas.height = height;
    }
    this.ctx.drawImage(video, src.x, src.y, src.w, src.h, 0, 0, INPUT_WIDTH, height);
    const { detections } = this.task.detectForVideo(this.canvas, this.stamp());
    const k = region.w / INPUT_WIDTH;
    const boxes = detections.flatMap(({ boundingBox: b, categories }) =>
      b ? [{ x: region.x + b.originX * k, y: region.y + b.originY * k, w: b.width * k, h: b.height * k, score: categories[0]?.score ?? 0 }] : [],
    );
    this.lastMs = performance.now() - t0;
    return boxes;
  }
}
