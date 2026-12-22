import { describe, expect, it } from 'vitest';
import { detectReps } from '@/lib/repDetection';
import { generateSyntheticSquat } from './synthetic';

describe('detectReps', () => {
  it('detects 2 clean complete reps with accurate bottom frames', () => {
    const { frames } = generateSyntheticSquat({
      cycles: [
        { durationSec: 2.2, hipDrop: 0.2 },
        { durationSec: 2.2, hipDrop: 0.22 },
      ],
    });
    const res = detectReps(frames, 'left');
    expect(res.reps).toHaveLength(2);
    expect(res.ignored).toHaveLength(0);
    expect(res.reps[0].repNumber).toBe(1);
    expect(res.reps[1].repNumber).toBe(2);
    expect(res.reps[0].bottomMs).toBeGreaterThan(res.reps[0].startMs);
    expect(res.reps[0].endMs).toBeGreaterThan(res.reps[0].bottomMs);
  });

  it('ignores shallow partial rep and records it as ignored', () => {
    const { frames } = generateSyntheticSquat({
      cycles: [
        { durationSec: 1.5, hipDrop: 0.05 }, // shallow partial
        { durationSec: 2.2, hipDrop: 0.2 }, // valid rep
      ],
    });
    const res = detectReps(frames, 'left');
    expect(res.reps).toHaveLength(1);
    expect(res.ignored.some((s) => s.reason === 'partial_rep')).toBe(true);
  });

  it('ignores walkout with horizontal hip drift and shallow vertical motion', () => {
    const { frames } = generateSyntheticSquat({
      cycles: [
        { durationSec: 1.8, hipDrop: 0.06, hipWalkX: 0.28 }, // walkout bounce
        { durationSec: 2.2, hipDrop: 0.2 }, // valid rep
      ],
    });
    const res = detectReps(frames, 'left');
    expect(res.reps).toHaveLength(1);
    expect(res.ignored.length).toBeGreaterThanOrEqual(1);
  });

  it('ignores trailing incomplete movement at end of clip', () => {
    const { frames } = generateSyntheticSquat({
      cycles: [{ durationSec: 2.0, hipDrop: 0.2 }],
      trailingIncompleteDrop: 0.16,
    });
    const res = detectReps(frames, 'left');
    expect(res.reps).toHaveLength(1);
    const ignoredPartial = res.ignored.find((s) => s.reason === 'partial_rep');
    expect(ignoredPartial).toBeDefined();
    expect(ignoredPartial!.startMs).toBeGreaterThanOrEqual(res.reps[0].endMs);
  });
});
