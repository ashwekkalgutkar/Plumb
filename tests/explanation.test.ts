import { describe, expect, it } from 'vitest';
import {
  buildExplanationPrompt,
  buildTemplateExplanation,
  explainPayloadSchema,
  validateModelExplanation,
} from '@/lib/explanation';
import type {
  ExplainRequest,
  MetricValue,
  RepMeasurements,
  RuleDefinition,
  RuleFinding,
} from '@/lib/types';

const rule: RuleDefinition = {
  id: 'depth',
  title: 'Squat depth',
  refPages: [2, 15],
  paraphrase: 'Hip below the top of the kneecap.',
  requiredLandmarks: ['hip', 'knee'],
  assessable: 'yes',
  measurementKey: 'depthDiff',
  sourceValue: 'Hip below knee; the unloaded back angle is about 45 degrees.',
  ourTolerance: {
    label: 'Engineering tolerance',
    metric: 'min',
    value: 0,
    unit: 'leg_lengths',
    reason: 'A 0.025 proxy buffer accounts for joint-center estimates.',
  },
  feedbackMeet: 'The measured hip proxy is below the knee proxy.',
  feedbackMiss: 'The measured hip proxy is above the knee proxy.',
  feedbackCannotAssess: 'The landmark estimate is uncertain.',
  enabled: true,
};

const metric: MetricValue = {
  value: -0.085,
  uncertainty: 0.122,
  unit: 'leg_lengths',
  estimated: true,
  evidenceFrame: 59,
  evidenceTimestampMs: 2458,
  geometryNote: 'Joint center proxies.',
};

const measurement: RepMeasurements = {
  repNumber: 1,
  side: 'left',
  midfootX: 0.5,
  footY: 0.9,
  facingDir: -1,
  footLengthPx: 100,
  legLengthPx: 400,
  depthDiff: metric,
  barLostFraction: 0.14,
  landmarkVisibility: {},
};

const finding: RuleFinding = {
  repNumber: 1,
  ruleId: 'depth',
  title: rule.title,
  refPages: rule.refPages,
  verdict: 'misses',
  advisory: false,
  measurement: metric,
  toleranceText: '≥ 0 leg_lengths',
  reason: 'The verdict is a scored miss at -0.085 leg_lengths.',
  uncertaintyFlipped: false,
  actionableCue: 'Use the hip-to-knee geometry as a depth cue.',
  sourceValue: rule.sourceValue,
  evidenceFrame: 59,
  evidenceTimestampMs: 2458,
};

const request: ExplainRequest = {
  skillMarkdown: '# Squat skill\nCite only supported pages.',
  barLoadContext: 'heavy',
  suitability: { status: 'ok', issues: [] },
  rules: [rule],
  reps: [
    {
      repNumber: 1,
      startFrame: 10,
      bottomFrame: 59,
      endFrame: 83,
      startMs: 500,
      bottomMs: 2458,
      endMs: 3460,
      romLegLengths: 0.32,
      complete: true,
    },
  ],
  measurements: [measurement],
  findings: [finding],
};

function validModelResult() {
  return {
    summary: 'Rep 1 at frame 59 and 2.458 s has a depth finding; the source describes about 45 degrees.',
    topFix: {
      ruleId: 'depth',
      repNumber: 1,
      explanation: 'The measurement is -0.085 leg_lengths.',
      cue: 'The 0.025 engineering buffer is not a document requirement.',
      refPages: [2, 15],
    },
    repNotes: [],
  };
}

describe('explanation grounding', () => {
  it('accepts grounded measurements, source numbers, tolerances, and valid pages', () => {
    const response = validateModelExplanation(validModelResult(), request);

    expect(response.source).toBe('llm');
    expect(response.topFix?.ruleId).toBe('depth');
    expect(response.topFix?.title).toBe('Squat depth');
  });

  it('rejects invented numbers, unsupported pages, and medical language', () => {
    expect(() =>
      validateModelExplanation(
        { ...validModelResult(), summary: 'Rep 1 moved 99 degrees.' },
        request
      )
    ).toThrow(/Ungrounded number/);

    expect(() =>
      validateModelExplanation(
        {
          ...validModelResult(),
          topFix: { ...validModelResult().topFix, refPages: [3] },
        },
        request
      )
    ).toThrow(/Invalid reference page/);

    expect(() =>
      validateModelExplanation(
        { ...validModelResult(), summary: 'Rep 1 is discussed on p. 3.' },
        request
      )
    ).toThrow(/not attached to a rule/);

    expect(() =>
      validateModelExplanation(
        { ...validModelResult(), summary: 'This can cause pain.' },
        request
      )
    ).toThrow(/medical or injury-related/);
  });

  it('keeps the top-fix selection deterministic and falls back transparently', () => {
    expect(() =>
      validateModelExplanation(
        {
          ...validModelResult(),
          topFix: { ...validModelResult().topFix, ruleId: 'unknown_rule' },
        },
        request
      )
    ).toThrow(/deterministic top-fix selection/);

    const fallback = buildTemplateExplanation(request, 'llm_api_key_missing');
    expect(fallback.source).toBe('template');
    expect(fallback.fallbackReason).toBe('llm_api_key_missing');
    expect(fallback.topFix?.repNumber).toBe(1);
  });

  it('passes the skill and structured findings to the explanation prompt', () => {
    const prompt = buildExplanationPrompt(request);
    expect(JSON.parse(prompt.user)).toMatchObject({ skillMarkdown: request.skillMarkdown });
    expect(prompt.user).toContain('"deterministicFindings"');
    expect(prompt.user).not.toContain('videoUrl');
  });

  it('rejects raw-video fields and unknown finding references', () => {
    const payload = {
      barLoadContext: request.barLoadContext,
      suitability: request.suitability,
      rules: request.rules,
      reps: request.reps,
      measurements: request.measurements,
    };
    expect(explainPayloadSchema.safeParse({ ...payload, videoUrl: 'blob:local-video' }).success).toBe(false);

    expect(() =>
      validateModelExplanation(
        {
          ...validModelResult(),
          repNotes: [
            {
              repNumber: 1,
              ruleId: 'unknown_rule',
              explanation: 'A note.',
              cue: 'Use the observed geometry.',
              refPages: [2],
            },
          ],
        },
        request
      )
    ).toThrow(/unavailable finding/);
  });
});
