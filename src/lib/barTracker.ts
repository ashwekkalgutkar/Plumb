import type { BarSample, FramePose, Point2D, Side } from './types';
import { clamp } from './smoothing';

export interface GrayFrame {
  width: number;
  height: number;
  data: Uint8Array; // luminance [0..255], length = width * height
  timestampMs: number;
  frameIndex: number;
}

export function imageDataToGrayFrame(
  img: ImageData,
  frameIndex: number,
  timestampMs: number
): GrayFrame {
  const len = img.width * img.height;
  const out = new Uint8Array(len);
  const src = img.data;
  for (let i = 0; i < len; i++) {
    const p = i * 4;
    out[i] = Math.round(0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2]);
  }
  return { width: img.width, height: img.height, data: out, frameIndex, timestampMs };
}

export function bitmapToGrayFrame(
  bitmap: ImageBitmap,
  frameIndex: number,
  timestampMs: number,
  maxWidth = 320
): GrayFrame {
  const scale = Math.min(1, maxWidth / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(16, Math.round(bitmap.width * scale));
  const h = Math.max(16, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not create canvas for bar tracking.');
  ctx.drawImage(bitmap, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  return imageDataToGrayFrame(data, frameIndex, timestampMs);
}

/**
 * Auto-detect the near barbell end / plate center on a standing frame.
 * Looks for circular contrast (either bright bar end inside dark bumper plate,
 * or dark sleeve end against lighter background) biased around the upper torso/shoulder zone,
 * penalizing vertical rack uprights (which have strong vertical uniformity above and below).
 */
export function autoDetectBarCenter(
  frame: GrayFrame,
  pose?: FramePose | null,
  side?: Side
): { point: Point2D; radiusNorm: number; confidence: number } {
  const { width: w, height: h, data } = frame;

  // Search box around shoulder/hip upper zone if pose is available
  let xMin = Math.round(w * 0.15);
  let xMax = Math.round(w * 0.85);
  let yMin = Math.round(h * 0.12);
  let yMax = Math.round(h * 0.55);

  const shoulder = side && pose?.landmarks[`${side}_shoulder`];
  const hip = side && pose?.landmarks[`${side}_hip`];
  if (shoulder && hip) {
    const bodySpan = Math.max(0.12, Math.abs(hip.y - shoulder.y));
    const cx = shoulder.x;
    const cy = shoulder.y;
    xMin = clamp(Math.round((cx - bodySpan * 0.85) * w), 8, w - 9);
    xMax = clamp(Math.round((cx + bodySpan * 0.85) * w), xMin + 8, w - 9);
    yMin = clamp(Math.round((cy - bodySpan * 0.55) * h), 8, h - 9);
    yMax = clamp(Math.round((cy + bodySpan * 0.35) * h), yMin + 8, h - 9);
  }

  const minSide = Math.min(w, h);
  const innerR = Math.max(3, Math.round(minSide * 0.02));
  const ringR = Math.max(innerR + 5, Math.round(minSide * 0.075));
  const outerR = Math.max(ringR + 6, Math.round(minSide * 0.14));

  let bestScore = -1;
  let bestX = (xMin + xMax) / 2;
  let bestY = (yMin + yMax) / 2;

  const sampleCircleMean = (cx: number, cy: number, radius: number, count = 12): number => {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const sx = Math.round(cx + Math.cos(a) * radius);
      const sy = Math.round(cy + Math.sin(a) * radius);
      if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
      sum += data[sy * w + sx];
      n++;
    }
    return n > 0 ? sum / n : 128;
  };

  const step = Math.max(2, Math.round(minSide / 110));

  for (let y = yMin; y <= yMax; y += step) {
    for (let x = xMin; x <= xMax; x += step) {
      const inner = data[y * w + x];
      const midDark = sampleCircleMean(x, y, ringR, 12);
      const midLight = sampleCircleMean(x, y, ringR * 0.55, 8);
      const outer = sampleCircleMean(x, y, outerR, 12);

      // Score bumper-plate pattern: dark concentric ring around a small metallic end,
      // contrasted against a brighter outer surround (rejects solid dark wall/vertical rack bar).
      const centerContrast = Math.abs(inner - midDark);
      const plateVsOuter = outer - midDark;
      const symmetryPenalty = Math.abs(
        sampleCircleMean(x - ringR * 0.5, y, innerR, 4) -
          sampleCircleMean(x + ringR * 0.5, y, innerR, 4)
      );
      const vertLinePenalty =
        Math.abs(data[clamp(y - outerR, 0, h - 1) * w + x] - midDark) < 18 &&
        Math.abs(data[clamp(y + outerR, 0, h - 1) * w + x] - midDark) < 18
          ? 28
          : 0;

      // Also reward a smooth dark disc ring (midDark and midLight close together)
      const darkPlateBonus = midDark < 75 ? (75 - midDark) * 0.7 : 0;
      const brightCoreBonus = inner > midDark + 25 ? (inner - midDark) * 0.5 : 0;
      const ringDiffPenalty = Math.abs(midDark - midLight) > 90 ? 15 : 0;

      let score =
        Math.max(0, plateVsOuter) * 1.1 +
        centerContrast * 0.45 +
        darkPlateBonus +
        brightCoreBonus -
        symmetryPenalty * 0.35 -
        vertLinePenalty -
        ringDiffPenalty;

      // Slight proximity bias toward shoulder if pose is known
      if (shoulder) {
        const dist = Math.hypot(x / w - shoulder.x, y / h - shoulder.y);
        score -= dist * 45;
      }

      if (score > bestScore) {
        bestScore = score;
        bestX = x;
        bestY = y;
      }
    }
  }

  const confidence = clamp(bestScore / 140, 0.1, 0.95);
  return {
    point: { x: bestX / w, y: bestY / h },
    radiusNorm: outerR / Math.max(w, h),
    confidence,
  };
}

interface PatchTemplate {
  size: number; // odd, e.g. 29
  data: Float32Array;
  mean: number;
  std: number;
}

function extractPatch(frame: GrayFrame, cx: number, cy: number, size: number): PatchTemplate | null {
  const half = Math.floor(size / 2);
  const { width: w, height: h, data } = frame;
  if (cx - half < 0 || cy - half < 0 || cx + half >= w || cy + half >= h) return null;

  const out = new Float32Array(size * size);
  let sum = 0;
  let k = 0;
  for (let dy = -half; dy <= half; dy++) {
    const row = (cy + dy) * w;
    for (let dx = -half; dx <= half; dx++) {
      const v = data[row + cx + dx];
      out[k++] = v;
      sum += v;
    }
  }
  const mean = sum / out.length;
  let varSum = 0;
  for (let i = 0; i < out.length; i++) {
    const d = out[i] - mean;
    varSum += d * d;
  }
  const std = Math.sqrt(varSum / out.length);
  if (std < 3) return null;
  return { size, data: out, mean, std };
}

function nccScore(
  frame: GrayFrame,
  cx: number,
  cy: number,
  tpl: PatchTemplate
): number {
  const size = tpl.size;
  const half = Math.floor(size / 2);
  const { width: w, height: h, data } = frame;
  if (cx - half < 0 || cy - half < 0 || cx + half >= w || cy + half >= h) return -1;

  const n = size * size;
  let sum = 0;
  let sumSq = 0;
  let dot = 0;
  let k = 0;
  for (let dy = -half; dy <= half; dy++) {
    const row = (cy + dy) * w;
    for (let dx = -half; dx <= half; dx++) {
      const v = data[row + cx + dx];
      sum += v;
      sumSq += v * v;
      dot += v * tpl.data[k++];
    }
  }
  const mean = sum / n;
  const variance = sumSq / n - mean * mean;
  if (variance < 9) return -1;
  const std = Math.sqrt(variance);
  const cov = dot / n - mean * tpl.mean;
  return cov / (std * tpl.std);
}

export interface TrackBarOptions {
  /** Minimum NCC correlation required to trust a tracked position; below this => lost: true. */
  minConfidence?: number;
  /** Patch half-radius fraction relative to min(width, height). */
  patchFraction?: number;
  /** Max single-frame jump fraction relative to image width/height. */
  maxJumpNorm?: number;
}

/**
 * Track the barbell end forward and backward from a seed point using Normalized Cross-Correlation (NCC)
 * with constant-velocity search prediction.
 *
 * INVARIANT: When NCC drops below `minConfidence`, emits `lost: true` and breaks the polyline.
 * NEVER invents or interpolates bar positions across lost frames.
 */
export function trackBarFromSeed(
  frames: GrayFrame[],
  seedFrameIndex: number,
  seedPoint: Point2D,
  options: TrackBarOptions = {}
): BarSample[] {
  if (frames.length === 0) return [];
  const minConfidence = options.minConfidence ?? 0.52;
  const maxJumpNorm = options.maxJumpNorm ?? 0.085;
  const refFrame = frames[clamp(seedFrameIndex, 0, frames.length - 1)];
  const minDim = Math.min(refFrame.width, refFrame.height);
  const rawSize = Math.round(minDim * (options.patchFraction ?? 0.14));
  const patchSize = Math.max(15, Math.min(41, rawSize % 2 === 0 ? rawSize + 1 : rawSize));
  const half = Math.floor(patchSize / 2);

  const seedX = clamp(Math.round(seedPoint.x * refFrame.width), half, refFrame.width - half - 1);
  const seedY = clamp(Math.round(seedPoint.y * refFrame.height), half, refFrame.height - half - 1);

  const seedTemplate = extractPatch(refFrame, seedX, seedY, patchSize);
  const out = new Array<BarSample>(frames.length);

  out[clamp(seedFrameIndex, 0, frames.length - 1)] = {
    frameIndex: refFrame.frameIndex,
    timestampMs: refFrame.timestampMs,
    x: seedX / refFrame.width,
    y: seedY / refFrame.height,
    confidence: seedTemplate ? 1 : 0,
    lost: !seedTemplate,
    source: 'user_seed',
  };

  if (!seedTemplate) {
    // Still emit honest lost samples for every other frame
    for (let i = 0; i < frames.length; i++) {
      if (i === seedFrameIndex) continue;
      out[i] = {
        frameIndex: frames[i].frameIndex,
        timestampMs: frames[i].timestampMs,
        x: 0,
        y: 0,
        confidence: 0,
        lost: true,
        source: 'tracked',
      };
    }
    return out;
  }

  const runDirection = (step: 1 | -1) => {
    let lastGoodX = seedX;
    let lastGoodY = seedY;
    let vx = 0;
    let vy = 0;
    let lostStreak = 0;

    for (let i = seedFrameIndex + step; i >= 0 && i < frames.length; i += step) {
      const f = frames[i];
      // Widen search window slightly when re-acquiring after lost frames
      const baseRadius = Math.max(10, Math.round(minDim * maxJumpNorm));
      const searchR = Math.min(Math.round(minDim * 0.25), lostStreak > 0 ? baseRadius * 2 : baseRadius);
      const predX = clamp(Math.round(lastGoodX + (lostStreak === 0 ? vx : 0)), half, f.width - half - 1);
      const predY = clamp(Math.round(lastGoodY + (lostStreak === 0 ? vy : 0)), half, f.height - half - 1);

      let bestScore = -1;
      let bestX = predX;
      let bestY = predY;

      // Coarse pass (step 2)
      const x0 = Math.max(half, predX - searchR);
      const x1 = Math.min(f.width - half - 1, predX + searchR);
      const y0 = Math.max(half, predY - searchR);
      const y1 = Math.min(f.height - half - 1, predY + searchR);

      for (let y = y0; y <= y1; y += 2) {
        for (let x = x0; x <= x1; x += 2) {
          const s = nccScore(f, x, y, seedTemplate);
          if (s > bestScore) {
            bestScore = s;
            bestX = x;
            bestY = y;
          }
        }
      }

      // Fine pass (1px around coarse peak)
      const fx0 = Math.max(half, bestX - 2);
      const fx1 = Math.min(f.width - half - 1, bestX + 2);
      const fy0 = Math.max(half, bestY - 2);
      const fy1 = Math.min(f.height - half - 1, bestY + 2);
      for (let y = fy0; y <= fy1; y++) {
        for (let x = fx0; x <= fx1; x++) {
          const s = nccScore(f, x, y, seedTemplate);
          if (s > bestScore) {
            bestScore = s;
            bestX = x;
            bestY = y;
          }
        }
      }

      if (bestScore >= minConfidence) {
        vx = clamp((bestX - lastGoodX) * 0.65, -20, 20);
        vy = clamp((bestY - lastGoodY) * 0.65, -28, 28);
        lastGoodX = bestX;
        lastGoodY = bestY;
        lostStreak = 0;

        out[i] = {
          frameIndex: f.frameIndex,
          timestampMs: f.timestampMs,
          x: bestX / f.width,
          y: bestY / f.height,
          confidence: Math.round(clamp(bestScore, 0, 1) * 1000) / 1000,
          lost: false,
          source: 'tracked',
        };
      } else {
        lostStreak++;
        out[i] = {
          frameIndex: f.frameIndex,
          timestampMs: f.timestampMs,
          x: lastGoodX / f.width,
          y: lastGoodY / f.height,
          confidence: Math.round(clamp(bestScore, 0, 1) * 1000) / 1000,
          lost: true,
          source: 'tracked',
        };
      }
    }
  };

  runDirection(1);
  runDirection(-1);
  return out;
}

export function barLostFractionInWindow(
  barSamples: BarSample[],
  startFrame: number,
  endFrame: number
): number {
  const slice = barSamples.filter((s) => s.frameIndex >= startFrame && s.frameIndex <= endFrame);
  if (slice.length === 0) return 1;
  const lostCount = slice.filter((s) => s.lost).length;
  return lostCount / slice.length;
}
