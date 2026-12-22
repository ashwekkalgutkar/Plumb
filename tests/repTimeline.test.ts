import { describe, expect, it } from 'vitest';
import { mapRepPhaseTimestamp } from '@/lib/repTimeline';
import type { RepSegment } from '@/lib/types';

const primary: RepSegment = {
  repNumber: 1,
  startFrame: 10,
  bottomFrame: 20,
  endFrame: 30,
  startMs: 500,
  bottomMs: 1500,
  endMs: 2500,
  romLegLengths: 0.3,
  complete: true,
};

const comparison: RepSegment = {
  repNumber: 2,
  startFrame: 40,
  bottomFrame: 55,
  endFrame: 70,
  startMs: 4000,
  bottomMs: 4600,
  endMs: 5200,
  romLegLengths: 0.32,
  complete: true,
};

describe('mapRepPhaseTimestamp', () => {
  it('maps the focused rep phase to the comparison rep using real timestamps', () => {
    expect(mapRepPhaseTimestamp(500, primary, comparison)).toBe(4000);
    expect(mapRepPhaseTimestamp(1500, primary, comparison)).toBe(4600);
    expect(mapRepPhaseTimestamp(2500, primary, comparison)).toBe(5200);
  });

  it('does not compare outside the focused rep or with invalid durations', () => {
    expect(mapRepPhaseTimestamp(499, primary, comparison)).toBeNull();
    expect(
      mapRepPhaseTimestamp(500, { ...primary, endMs: primary.startMs }, comparison)
    ).toBeNull();
  });
});
