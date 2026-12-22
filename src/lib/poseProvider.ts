import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { FramePose, Landmark, PoseLandmarkName, Side } from './types';

export const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm';
export const MEDIAPIPE_HEAVY_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task';

/** Visibility >= 0.55 is treated as observed; below this is marked estimated/occluded (dashed). */
export const OBSERVED_VISIBILITY_THRESHOLD = 0.55;

export const MEDIAPIPE_INDEX_MAP: Array<[number, PoseLandmarkName]> = [
  [0, 'nose'],
  [2, 'left_eye'],
  [5, 'right_eye'],
  [7, 'left_ear'],
  [8, 'right_ear'],
  [11, 'left_shoulder'],
  [12, 'right_shoulder'],
  [13, 'left_elbow'],
  [14, 'right_elbow'],
  [15, 'left_wrist'],
  [16, 'right_wrist'],
  [23, 'left_hip'],
  [24, 'right_hip'],
  [25, 'left_knee'],
  [26, 'right_knee'],
  [27, 'left_ankle'],
  [28, 'right_ankle'],
  [29, 'left_heel'],
  [30, 'right_heel'],
  [31, 'left_foot_index'],
  [32, 'right_foot_index'],
];

export function convertMediaPipeLandmarks(
  raw: NormalizedLandmark[]
): Partial<Record<PoseLandmarkName, Landmark>> {
  const out: Partial<Record<PoseLandmarkName, Landmark>> = {};
  for (const [idx, name] of MEDIAPIPE_INDEX_MAP) {
    const lm = raw[idx];
    if (!lm) continue;
    const visibility = typeof lm.visibility === 'number' ? lm.visibility : 0;
    out[name] = {
      x: lm.x,
      y: lm.y,
      z: lm.z ?? 0,
      visibility,
      observed: visibility >= OBSERVED_VISIBILITY_THRESHOLD,
    };
  }
  return out;
}

/**
 * Choose the single camera-facing side ONCE per video so we never flip sides mid-rep.
 */
export function selectCameraFacingSide(frames: FramePose[]): Side {
  let leftScore = 0;
  let rightScore = 0;
  const sideKeys = ['hip', 'knee', 'ankle', 'heel', 'foot_index', 'shoulder'] as const;

  for (const frame of frames) {
    for (const k of sideKeys) {
      const l = frame.landmarks[`left_${k}`];
      const r = frame.landmarks[`right_${k}`];
      if (l) leftScore += l.visibility * (k === 'shoulder' ? 0.5 : 1);
      if (r) rightScore += r.visibility * (k === 'shoulder' ? 0.5 : 1);
    }
  }
  return leftScore >= rightScore ? 'left' : 'right';
}

export interface PoseInputFrame {
  frameIndex: number;
  timestampMs: number;
  width: number;
  height: number;
  bitmap: ImageBitmap;
}

export interface PoseProviderCallbacks {
  onStatus?: (msg: string) => void;
  onFrame?: (pose: FramePose, done: number, total: number) => void;
}

export interface PoseProvider {
  readonly backend: 'worker-gpu' | 'worker-cpu' | 'main-gpu' | 'main-cpu';
  init(onStatus?: (msg: string) => void): Promise<void>;
  processFrames(
    frames: PoseInputFrame[],
    callbacks?: PoseProviderCallbacks,
    signal?: AbortSignal
  ): Promise<FramePose[]>;
  dispose(): void;
}

/**
 * MediaPipe Pose Landmarker Heavy running on the main thread (yielded per frame),
 * used as a transparent fallback when OffscreenCanvas/WebGL fails inside a Worker.
 */
export class MainThreadMediaPipePoseProvider implements PoseProvider {
  backend: 'main-gpu' | 'main-cpu' = 'main-gpu';
  private landmarker: PoseLandmarker | null = null;

  async init(onStatus?: (msg: string) => void): Promise<void> {
    onStatus?.('Loading MediaPipe vision runtime…');
    const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);

    onStatus?.('Loading Pose Landmarker Heavy (GPU)…');
    try {
      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MEDIAPIPE_HEAVY_MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numPoses: 2,
        minPoseDetectionConfidence: 0.4,
        minPosePresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
      });
      this.backend = 'main-gpu';
    } catch {
      onStatus?.('GPU delegate unavailable; loading Pose Landmarker Heavy (CPU)…');
      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MEDIAPIPE_HEAVY_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numPoses: 2,
        minPoseDetectionConfidence: 0.4,
        minPosePresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
      });
      this.backend = 'main-cpu';
    }
  }

  async processFrames(
    frames: PoseInputFrame[],
    callbacks?: PoseProviderCallbacks,
    signal?: AbortSignal
  ): Promise<FramePose[]> {
    if (!this.landmarker) throw new Error('PoseProvider not initialized.');
    const results: FramePose[] = [];
    let lastTs = -1;

    for (let i = 0; i < frames.length; i++) {
      if (signal?.aborted) throw new DOMException('Pose inference aborted', 'AbortError');
      const f = frames[i];
      // MediaPipe VIDEO mode requires strictly monotonically increasing timestamps.
      const ts = f.timestampMs > lastTs ? f.timestampMs : lastTs + 1;
      lastTs = ts;

      const detection = this.landmarker.detectForVideo(f.bitmap, ts);
      const allPersonLandmarks = detection.landmarks.map(convertMediaPipeLandmarks);
      const primary = allPersonLandmarks[0] ?? {};

      const pose: FramePose = {
        frameIndex: f.frameIndex,
        timestampMs: f.timestampMs,
        width: f.width,
        height: f.height,
        landmarks: primary,
        personCount: detection.landmarks.length,
        allPersonLandmarks,
      };
      results.push(pose);
      callbacks?.onFrame?.(pose, i + 1, frames.length);

      // Yield to keep UI responsive while running offline.
      if (i % 2 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    return results;
  }

  dispose(): void {
    this.landmarker?.close();
    this.landmarker = null;
  }
}

/**
 * Worker-backed MediaPipe Heavy PoseProvider.
 * Falls back cleanly to main-thread provider if Worker initialization throws.
 */
export class WorkerMediaPipePoseProvider implements PoseProvider {
  backend: 'worker-gpu' | 'worker-cpu' = 'worker-gpu';
  private worker: Worker | null = null;

  async init(onStatus?: (msg: string) => void): Promise<void> {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
      throw new Error('Web Worker or OffscreenCanvas not supported.');
    }

    const worker = new Worker(new URL('../workers/pose.worker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker = worker;

    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Worker init timed out')), 45000);
      worker.onmessage = (ev: MessageEvent) => {
        const msg = ev.data;
        if (msg.type === 'status') {
          onStatus?.(msg.message);
        } else if (msg.type === 'ready') {
          window.clearTimeout(timeout);
          this.backend = msg.delegate === 'GPU' ? 'worker-gpu' : 'worker-cpu';
          resolve();
        } else if (msg.type === 'error') {
          window.clearTimeout(timeout);
          reject(new Error(msg.message));
        }
      };
      worker.onerror = (err) => {
        window.clearTimeout(timeout);
        reject(new Error(err.message || 'Worker script error'));
      };
      worker.postMessage({
        type: 'init',
        wasmUrl: MEDIAPIPE_WASM_URL,
        modelUrl: MEDIAPIPE_HEAVY_MODEL_URL,
      });
    });
  }

  async processFrames(
    frames: PoseInputFrame[],
    callbacks?: PoseProviderCallbacks,
    signal?: AbortSignal
  ): Promise<FramePose[]> {
    if (!this.worker) throw new Error('Worker not initialized.');
    const worker = this.worker;
    const results: FramePose[] = [];
    let lastTs = -1;

    for (let i = 0; i < frames.length; i++) {
      if (signal?.aborted) throw new DOMException('Pose inference aborted', 'AbortError');
      const f = frames[i];
      const ts = f.timestampMs > lastTs ? f.timestampMs : lastTs + 1;
      lastTs = ts;

      // Clone bitmap so caller can still use frames for bar tracking/preview.
      const copy = await createImageBitmap(f.bitmap);
      const pose = await new Promise<FramePose>((resolve, reject) => {
        const onMsg = (ev: MessageEvent) => {
          const msg = ev.data;
          if (msg.type === 'frame_result' && msg.frameIndex === f.frameIndex) {
            worker.removeEventListener('message', onMsg);
            resolve({
              frameIndex: f.frameIndex,
              timestampMs: f.timestampMs,
              width: f.width,
              height: f.height,
              landmarks: msg.landmarks,
              personCount: msg.personCount,
              allPersonLandmarks: msg.allPersonLandmarks,
            });
          } else if (msg.type === 'error') {
            worker.removeEventListener('message', onMsg);
            reject(new Error(msg.message));
          }
        };
        worker.addEventListener('message', onMsg);
        worker.postMessage(
          { type: 'detect', frameIndex: f.frameIndex, timestampMs: ts, bitmap: copy },
          [copy]
        );
      });

      results.push(pose);
      callbacks?.onFrame?.(pose, i + 1, frames.length);
    }

    return results;
  }

  dispose(): void {
    this.worker?.postMessage({ type: 'dispose' });
    this.worker?.terminate();
    this.worker = null;
  }
}

/**
 * Create the best available PoseProvider (Worker first, main-thread fallback if Worker init fails).
 */
export async function createPoseProvider(onStatus?: (msg: string) => void): Promise<PoseProvider> {
  try {
    const workerProvider = new WorkerMediaPipePoseProvider();
    await workerProvider.init(onStatus);
    return workerProvider;
  } catch (err) {
    onStatus?.(
      `Worker mode unavailable (${err instanceof Error ? err.message : 'fallback'}); switching to main-thread inference…`
    );
    const mainProvider = new MainThreadMediaPipePoseProvider();
    await mainProvider.init(onStatus);
    return mainProvider;
  }
}
