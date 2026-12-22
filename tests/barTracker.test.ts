import { describe, expect, it } from 'vitest';
import { autoDetectBarCenter, trackBarFromSeed, type GrayFrame } from '@/lib/barTracker';

function makeDiscFrame(
  w: number,
  h: number,
  cx: number,
  cy: number,
  frameIndex: number,
  timestampMs: number,
  occluded = false
): GrayFrame {
  const data = new Uint8Array(w * h);
  data.fill(210); // light gym background
  // Add a thin dark vertical rack upright far from the plate
  for (let y = 0; y < h; y++) {
    for (let x = 22; x < 26; x++) data[y * w + x] = 25;
  }
  if (!occluded) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < 4) data[y * w + x] = 195; // bright metallic bar end
        else if (d < 18) data[y * w + x] = 18; // solid black bumper plate
      }
    }
  }
  return { width: w, height: h, data, frameIndex, timestampMs };
}

describe('barTracker', () => {
  it('auto-detects bumper plate center instead of vertical rack upright', () => {
    const f = makeDiscFrame(160, 200, 96, 70, 0, 0);
    const det = autoDetectBarCenter(f);
    expect(Math.abs(det.point.x * 160 - 96)).toBeLessThan(12);
    expect(Math.abs(det.point.y * 200 - 70)).toBeLessThan(12);
  });

  it('tracks moving plate accurately and breaks the path when occluded', () => {
    const frames: GrayFrame[] = [];
    for (let i = 0; i < 10; i++) {
      const cy = 60 + i * 5;
      const occluded = i === 5 || i === 6;
      frames.push(makeDiscFrame(160, 200, 90, cy, i, i * 40, occluded));
    }

    const samples = trackBarFromSeed(frames, 0, { x: 90 / 160, y: 60 / 200 }, {
      minConfidence: 0.55,
      patchFraction: 0.2,
    });

    expect(samples).toHaveLength(10);
    expect(samples[0].lost).toBe(false);
    expect(samples[3].lost).toBe(false);
    expect(Math.abs(samples[3].y * 200 - 75)).toBeLessThan(3);

    // Occluded frames MUST be marked lost (never invented)
    expect(samples[5].lost).toBe(true);
    expect(samples[6].lost).toBe(true);

    // Re-acquires cleanly after occlusion clears
    expect(samples[8].lost).toBe(false);
    expect(Math.abs(samples[8].y * 200 - 100)).toBeLessThan(4);
  });
});
