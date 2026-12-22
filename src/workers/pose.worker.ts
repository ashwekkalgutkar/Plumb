/// <reference lib="webworker" />
import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { Landmark, PoseLandmarkName } from '../lib/types';

const OBSERVED_VISIBILITY_THRESHOLD = 0.55;
const MEDIAPIPE_INDEX_MAP: Array<[number, PoseLandmarkName]> = [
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

function convertLandmarks(raw: NormalizedLandmark[]): Partial<Record<PoseLandmarkName, Landmark>> {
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

let landmarker: PoseLandmarker | null = null;

self.onmessage = async (ev: MessageEvent) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      self.postMessage({ type: 'status', message: 'Worker: loading MediaPipe runtime…' });
      const vision = await FilesetResolver.forVisionTasks(msg.wasmUrl);
      self.postMessage({ type: 'status', message: 'Worker: loading Pose Landmarker Heavy…' });
      let delegate: 'GPU' | 'CPU' = 'GPU';
      try {
        landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: msg.modelUrl, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numPoses: 2,
          minPoseDetectionConfidence: 0.4,
          minPosePresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        });
      } catch {
        delegate = 'CPU';
        self.postMessage({ type: 'status', message: 'Worker: GPU unavailable, using CPU Heavy…' });
        landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: msg.modelUrl, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numPoses: 2,
          minPoseDetectionConfidence: 0.4,
          minPosePresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        });
      }
      self.postMessage({ type: 'ready', delegate });
    } else if (msg.type === 'detect') {
      if (!landmarker) {
        self.postMessage({ type: 'error', message: 'PoseLandmarker not initialized in worker.' });
        return;
      }
      const bitmap: ImageBitmap = msg.bitmap;
      const detection = landmarker.detectForVideo(bitmap, msg.timestampMs);
      bitmap.close();

      const allPersonLandmarks = detection.landmarks.map(convertLandmarks);
      self.postMessage({
        type: 'frame_result',
        frameIndex: msg.frameIndex,
        personCount: detection.landmarks.length,
        landmarks: allPersonLandmarks[0] ?? {},
        allPersonLandmarks,
      });
    } else if (msg.type === 'dispose') {
      landmarker?.close();
      landmarker = null;
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : 'Worker inference error',
    });
  }
};
