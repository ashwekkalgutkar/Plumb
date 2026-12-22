import type { FramePose, IgnoredSegment, RepSegment, Side } from './types';
import { median, smoothSeries } from './smoothing';

export interface RepDetectionResult {
  reps: RepSegment[];
  ignored: IgnoredSegment[];
  smoothedHipY: number[];
  standingHipY: number;
  legLengthNorm: number;
}

export interface RepDetectionOptions {
  /** Minimum downward excursion (fraction of leg length) to begin tracking a descent. */
  enterDescentFrac?: number;
  /** Minimum vertical range of motion (fraction of leg length) to qualify as a full squat rep. */
  minRomFrac?: number;
  /** How close back to standing hip Y (fraction of leg length) to close the rep. */
  returnStandingFrac?: number;
  /** Max horizontal hip drift (fraction of leg length) inside a segment before flagging walkout/racking. */
  maxHorizontalWalkFrac?: number;
  /** Minimum rep duration in milliseconds. */
  minRepDurationMs?: number;
}

function estimateLegLengthNorm(frames: FramePose[], side: Side): number {
  const lengths: number[] = [];
  for (const f of frames) {
    const hip = f.landmarks[`${side}_hip`];
    const knee = f.landmarks[`${side}_knee`];
    const ankle = f.landmarks[`${side}_ankle`];
    if (!hip || !knee || !ankle) continue;
    if (hip.visibility < 0.4 || knee.visibility < 0.4 || ankle.visibility < 0.4) continue;
    const femur = Math.hypot(hip.x - knee.x, hip.y - knee.y);
    const tibia = Math.hypot(knee.x - ankle.x, knee.y - ankle.y);
    if (femur + tibia > 0.05) lengths.push(femur + tibia);
  }
  return lengths.length > 0 ? median(lengths) : 0.35;
}

/**
 * Hysteresis rep detector operating on smoothed camera-facing hip Y (image coords: larger Y = lower hip).
 * Explicitly filters out:
 *   - walkout (early horizontal hip travel at standing height)
 *   - racking (late horizontal hip travel returning to rack)
 *   - partial/half-finished movements (insufficient ROM or never returns to standing)
 *
 * Uses real frame timestamps from FramePose.timestampMs.
 */
export function detectReps(
  frames: FramePose[],
  side: Side,
  options: RepDetectionOptions = {}
): RepDetectionResult {
  if (frames.length < 5) {
    return { reps: [], ignored: [], smoothedHipY: [], standingHipY: 0, legLengthNorm: 0.35 };
  }

  const enterDescentFrac = options.enterDescentFrac ?? 0.09;
  const minRomFrac = options.minRomFrac ?? 0.25;
  const returnStandingFrac = options.returnStandingFrac ?? 0.08;
  const maxHorizontalWalkFrac = options.maxHorizontalWalkFrac ?? 0.38;
  const minRepDurationMs = options.minRepDurationMs ?? 650;

  const legLengthNorm = estimateLegLengthNorm(frames, side);
  const timestamps = frames.map((f) => f.timestampMs);

  // Extract raw hip Y and hip X (carry forward previous only for detector continuity on single dropped frames)
  const rawHipY: number[] = [];
  const rawHipX: number[] = [];
  let lastY = frames[0].landmarks[`${side}_hip`]?.y ?? 0.4;
  let lastX = frames[0].landmarks[`${side}_hip`]?.x ?? 0.5;
  for (const f of frames) {
    const hip = f.landmarks[`${side}_hip`];
    if (hip && hip.visibility >= 0.3) {
      lastY = hip.y;
      lastX = hip.x;
    }
    rawHipY.push(lastY);
    rawHipX.push(lastX);
  }

  const smoothedHipY = smoothSeries(rawHipY, timestamps, 1.0, 0.015);
  const smoothedHipX = smoothSeries(rawHipX, timestamps, 0.8, 0.01);

  // Standing baseline = 15th percentile of smoothed hip Y (higher hip = smaller Y)
  const sortedY = [...smoothedHipY].sort((a, b) => a - b);
  const p15Idx = Math.max(0, Math.floor(sortedY.length * 0.15));
  const standingHipY = sortedY[p15Idx];

  const enterThreshold = standingHipY + legLengthNorm * enterDescentFrac;
  const exitThreshold = standingHipY + legLengthNorm * returnStandingFrac;

  const reps: RepSegment[] = [];
  const ignored: IgnoredSegment[] = [];

  let state: 'standing' | 'in_rep' = 'standing';
  let startIdx = 0;
  let bottomIdx = 0;
  let bottomY = -Infinity;

  // Track peak standing baseline before entering each rep to catch walkout/racking
  for (let i = 0; i < frames.length; i++) {
    const y = smoothedHipY[i];

    if (state === 'standing') {
      if (y > enterThreshold) {
        // Walk backwards slightly to find the local descent start
        startIdx = i;
        while (startIdx > 0 && smoothedHipY[startIdx - 1] > exitThreshold) {
          startIdx--;
          if (i - startIdx > 30) break;
        }
        state = 'in_rep';
        bottomIdx = i;
        bottomY = y;
      }
    } else {
      if (y > bottomY) {
        bottomY = y;
        bottomIdx = i;
      }
      if (y <= exitThreshold) {
        const endIdx = i;
        const durationMs = frames[endIdx].timestampMs - frames[startIdx].timestampMs;
        const rom = (bottomY - Math.min(smoothedHipY[startIdx], smoothedHipY[endIdx])) / legLengthNorm;

        // Horizontal drift across the segment identifies walkout / racking
        let minX = Infinity;
        let maxX = -Infinity;
        for (let k = startIdx; k <= endIdx; k++) {
          if (smoothedHipX[k] < minX) minX = smoothedHipX[k];
          if (smoothedHipX[k] > maxX) maxX = smoothedHipX[k];
        }
        const horizDrift = (maxX - minX) / legLengthNorm;

        if (horizDrift > maxHorizontalWalkFrac && rom < minRomFrac * 1.4) {
          const isEarly = startIdx < frames.length * 0.25;
          ignored.push({
            startFrame: frames[startIdx].frameIndex,
            endFrame: frames[endIdx].frameIndex,
            startMs: frames[startIdx].timestampMs,
            endMs: frames[endIdx].timestampMs,
            reason: isEarly ? 'walkout' : 'racking',
            detail: `Horizontal hip drift ${(horizDrift * 100).toFixed(0)}% of leg length — ignored as ${
              isEarly ? 'walkout' : 'racking'
            }.`,
          });
        } else if (rom < minRomFrac || durationMs < minRepDurationMs) {
          ignored.push({
            startFrame: frames[startIdx].frameIndex,
            endFrame: frames[endIdx].frameIndex,
            startMs: frames[startIdx].timestampMs,
            endMs: frames[endIdx].timestampMs,
            reason: 'partial_rep',
            detail: `Vertical ROM ${(rom * 100).toFixed(0)}% of leg length (${(durationMs / 1000).toFixed(2)} s) — below full-rep threshold.`,
          });
        } else {
          // Refine bottom to actual raw/smoothed lowest hip point inside window
          reps.push({
            repNumber: reps.length + 1,
            startFrame: frames[startIdx].frameIndex,
            bottomFrame: frames[bottomIdx].frameIndex,
            endFrame: frames[endIdx].frameIndex,
            startMs: frames[startIdx].timestampMs,
            bottomMs: frames[bottomIdx].timestampMs,
            endMs: frames[endIdx].timestampMs,
            romLegLengths: Math.round(rom * 1000) / 1000,
            complete: true,
          });
        }

        state = 'standing';
        bottomY = -Infinity;
      }
    }
  }

  // Trailing incomplete movement at end of clip (never count as a rep!)
  if (state === 'in_rep') {
    const endIdx = frames.length - 1;
    const rom = (bottomY - smoothedHipY[startIdx]) / legLengthNorm;
    if (rom >= enterDescentFrac) {
      ignored.push({
        startFrame: frames[startIdx].frameIndex,
        endFrame: frames[endIdx].frameIndex,
        startMs: frames[startIdx].timestampMs,
        endMs: frames[endIdx].timestampMs,
        reason: endIdx >= frames.length - 2 ? 'partial_rep' : 'racking',
        detail: 'Did not return to standing before clip ended — ignored as incomplete rep.',
      });
    }
  }

  return { reps, ignored, smoothedHipY, standingHipY, legLengthNorm };
}
