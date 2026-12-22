import { describe, expect, it } from 'vitest';
import {
  ACCURACY_SAMPLE_COUNT,
  computeAccuracyReport,
  evenlySpacedAccuracyTimes,
  hasCompleteAccuracyAnnotations,
  type AccuracyAnnotation,
  type AccuracySample,
} from '../src/lib/accuracy';

function completeAnnotation(): AccuracyAnnotation {
  return {
    points: {
      hip: { x: 0.5, y: 0.7 },
      knee: { x: 0.5, y: 0.6 },
      ankle: { x: 0.3, y: 0.8 },
      plate: { x: 0.5, y: 0.2 },
    },
    depthCall: 'below',
  };
}

function sample(sampleNumber: number): AccuracySample {
  return {
    sampleNumber,
    timestampMs: sampleNumber * 100,
    estimates: {
      hip: { x: 0.4, y: 0.7 },
      knee: { x: 0.5, y: 0.6 },
      ankle: { x: 0.3, y: 0.8 },
      plate: { x: 0.4, y: 0.2 },
    },
    landmarkVisibility: { hip: 0.4, knee: 0.9, ankle: 0.9 },
  };
}

describe('accuracy verification', () => {
  it('creates 30 ordered target times inside the clip duration', () => {
    const times = evenlySpacedAccuracyTimes(8);
    expect(times).toHaveLength(ACCURACY_SAMPLE_COUNT);
    expect(times[0]).toBeGreaterThan(0);
    expect(times.at(-1)).toBeLessThan(8);
    expect(times.every((time, index) => index === 0 || time > times[index - 1])).toBe(true);
  });

  it('requires every point and a depth call on all 30 frames', () => {
    const samples = Array.from({ length: ACCURACY_SAMPLE_COUNT }, (_, index) => sample(index));
    const annotations = Object.fromEntries(
      samples.map((frame) => [frame.sampleNumber, completeAnnotation()])
    );
    expect(hasCompleteAccuracyAnnotations(samples, annotations)).toBe(true);

    delete annotations[0].points.hip;
    expect(hasCompleteAccuracyAnnotations(samples, annotations)).toBe(false);
    annotations[0].unavailablePoints = { hip: true };
    expect(hasCompleteAccuracyAnnotations(samples, annotations)).toBe(true);
    annotations[0] = completeAnnotation();
    delete annotations[1].depthCall;
    expect(hasCompleteAccuracyAnnotations(samples, annotations)).toBe(false);
  });

  it('reports measured pixel error, unavailable estimates, visibility and depth agreement honestly', () => {
    const first = sample(0);
    const second = sample(1);
    delete second.estimates.hip;
    delete second.estimates.knee;
    const firstAnnotation = completeAnnotation();
    delete firstAnnotation.points.knee;
    firstAnnotation.unavailablePoints = { knee: true };
    const annotations = {
      0: firstAnnotation,
      1: { ...completeAnnotation(), depthCall: 'uncertain' as const },
    };

    const report = computeAccuracyReport([first, second], annotations, 1000, 500);

    expect(report.pointErrors.hip.meanPx).toBeCloseTo(100);
    expect(report.pointErrors.hip.compared).toBe(1);
    expect(report.pointErrors.hip.estimateUnavailable).toBe(1);
    expect(report.pointErrors.hip.lowVisibility).toBe(1);
    expect(report.pointErrors.knee.manualUnavailable).toBe(1);
    expect(report.pointErrors.plate.meanPx).toBeCloseTo(100);
    expect(report.depthAgreement).toEqual({
      matches: 1,
      disagreements: 0,
      compared: 1,
      manualUncertain: 1,
      estimateUnavailable: 0,
      agreementPercent: 100,
    });
  });
});
