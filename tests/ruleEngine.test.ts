import { describe, expect, it } from 'vitest';
import { evaluateMeasurements, formatTolerance } from '@/lib/ruleEngine';
import type { RepMeasurements, RepSegment, RuleDefinition } from '@/lib/types';

const rep: RepSegment = {
  repNumber: 1,
  startFrame: 10,
  bottomFrame: 20,
  endFrame: 30,
  startMs: 500,
  bottomMs: 1000,
  endMs: 1500,
  romLegLengths: 0.3,
  complete: true,
};

const depthRule: RuleDefinition = {
  id: 'depth',
  title: 'Depth',
  refPages: [2],
  paraphrase: 'Hip below knee.',
  requiredLandmarks: ['hip', 'knee'],
  assessable: 'yes',
  measurementKey: 'depthDiff',
  sourceValue: 'Hip drops below knee.',
  ourTolerance: {
    label: 'Engineering tolerance',
    metric: 'min',
    value: 0,
    unit: 'leg_lengths',
    reason: 'Proxy allowance.',
  },
  feedbackMeet: 'Meets cue.',
  feedbackMiss: 'Misses cue.',
  feedbackCannotAssess: 'Cannot assess cue.',
  enabled: true,
};

function measurement(
  key: 'depthDiff' | 'barMidfootMax',
  value: number,
  uncertainty: number
): RepMeasurements {
  const metric = {
    value,
    uncertainty,
    unit: key === 'depthDiff' ? 'leg_lengths' as const : 'foot_lengths' as const,
    estimated: true,
    evidenceFrame: 23,
    evidenceTimestampMs: 1230,
    geometryNote: 'Synthetic evidence.',
  };
  return {
    repNumber: 1,
    side: 'left',
    midfootX: 0.5,
    footY: 0.9,
    facingDir: -1,
    footLengthPx: 100,
    legLengthPx: 400,
    depthDiff: key === 'depthDiff' ? metric : undefined,
    barMidfootMax: key === 'barMidfootMax' ? metric : undefined,
    barLostFraction: 0,
    landmarkVisibility: {},
  };
}

describe('evaluateMeasurements', () => {
  it('returns Cannot assess when perturbation across measurement uncertainty flips a verdict', () => {
    const [finding] = evaluateMeasurements(
      [depthRule],
      [measurement('depthDiff', -0.01, 0.02)],
      [rep],
      'heavy'
    );

    expect(finding.verdict).toBe('cannot_assess');
    expect(finding.uncertaintyFlipped).toBe(true);
    expect(finding.evidenceFrame).toBe(23);
    expect(finding.evidenceTimestampMs).toBe(1230);
  });

  it('keeps advisory measurements out of pass/fail verdicts', () => {
    const advisoryRule = { ...depthRule, advisory: true };
    const [finding] = evaluateMeasurements(
      [advisoryRule],
      [measurement('depthDiff', 0.1, 0.01)],
      [rep],
      'heavy'
    );

    expect(finding.verdict).toBeNull();
    expect(finding.reason).toContain('Advisory only');
  });

  it('returns Cannot assess for unknown measurement keys and non-side-view rules', () => {
    const unknown = { ...depthRule, id: 'new_rule', measurementKey: 'newMetric' };
    const sideViewOnly = {
      ...depthRule,
      id: 'stance',
      assessable: 'no' as const,
      measurementKey: null,
    };
    const findings = evaluateMeasurements(
      [unknown, sideViewOnly],
      [measurement('depthDiff', 0.1, 0.01)],
      [rep],
      'heavy'
    );

    expect(findings.map((finding) => finding.verdict)).toEqual([
      'cannot_assess',
      'cannot_assess',
    ]);
    expect(findings.every((finding) => finding.evidenceFrame === rep.bottomFrame)).toBe(true);
  });

  it('keeps a finding for each rep when its measurement object is missing', () => {
    const [finding] = evaluateMeasurements([depthRule], [], [rep], 'heavy');

    expect(finding.verdict).toBe('cannot_assess');
    expect(finding.evidenceFrame).toBe(rep.bottomFrame);
    expect(finding.evidenceTimestampMs).toBe(rep.bottomMs);
  });

  it('uses warm-up tolerance when selected and omits disabled rules', () => {
    const barRule: RuleDefinition = {
      ...depthRule,
      id: 'bar_over_midfoot',
      measurementKey: 'barMidfootMax',
      ourTolerance: {
        label: 'Engineering tolerance',
        metric: 'abs_max',
        value: 0.25,
        warmupValue: 0.45,
        unit: 'foot_lengths',
        reason: 'Tracking allowance.',
      },
    };
    const barMeasurement = measurement('barMidfootMax', 0.3, 0.02);
    const heavyFinding = evaluateMeasurements([barRule], [barMeasurement], [rep], 'heavy')[0];
    const warmupFinding = evaluateMeasurements([barRule], [barMeasurement], [rep], 'warmup')[0];
    const disabled = evaluateMeasurements(
      [{ ...barRule, enabled: false }],
      [barMeasurement],
      [rep],
      'warmup'
    );

    expect(heavyFinding.verdict).toBe('misses');
    expect(warmupFinding.verdict).toBe('meets');
    expect(formatTolerance(barRule, 'warmup')).toBe('≤ ±0.45 foot_lengths');
    expect(disabled).toEqual([]);
  });
});
