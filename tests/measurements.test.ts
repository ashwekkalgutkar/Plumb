import { describe, expect, it } from 'vitest';
import { detectReps } from '@/lib/repDetection';
import { measureRep } from '@/lib/measurements';
import { generateSyntheticSquat } from './synthetic';

describe('measureRep', () => {
  it('computes positive depthDiff for below-parallel squat and negative for high squat', () => {
    const deep = generateSyntheticSquat({
      facing: 'left',
      cycles: [{ durationSec: 2.2, hipDrop: 0.2, bottomHipMinusKnee: 0.04 }],
    });
    const high = generateSyntheticSquat({
      facing: 'left',
      cycles: [{ durationSec: 2.2, hipDrop: 0.16, bottomHipMinusKnee: -0.05 }],
    });

    const deepRep = detectReps(deep.frames, 'left').reps[0];
    const highRep = detectReps(high.frames, 'left').reps[0];

    const mDeep = measureRep(deep.frames, deep.barSamples, deepRep, 'left');
    const mHigh = measureRep(high.frames, high.barSamples, highRep, 'left');

    expect(mDeep.depthDiff?.value).toBeGreaterThan(0.05);
    expect(mHigh.depthDiff?.value).toBeLessThan(-0.05);
  });

  it('measures back angle near 45° and detects chest-first early ascent delta', () => {
    const chestFirst = generateSyntheticSquat({
      facing: 'left',
      cycles: [
        {
          durationSec: 2.4,
          hipDrop: 0.2,
          bottomBackAngleDeg: 45,
          ascentBackDeltaDeg: 18,
        },
      ],
    });
    const rep = detectReps(chestFirst.frames, 'left').reps[0];
    const m = measureRep(chestFirst.frames, chestFirst.barSamples, rep, 'left');

    expect(m.backAngleBottom?.value).toBeGreaterThan(38);
    expect(m.backAngleBottom?.value).toBeLessThan(52);
    expect(m.ascentBackAngleDelta?.value).toBeGreaterThan(10);
  });

  it('marks bar metrics undefined when bar is lost for >50% of frames', () => {
    const syn = generateSyntheticSquat({
      cycles: [{ durationSec: 2.0, hipDrop: 0.2 }],
    });
    const rep = detectReps(syn.frames, 'left').reps[0];
    const lostBars = syn.barSamples.map((b, i) => ({
      ...b,
      lost: i % 5 !== 0, // 80% lost
      confidence: 0.1,
    }));
    const m = measureRep(syn.frames, lostBars, rep, 'left');
    expect(m.barLostFraction).toBeGreaterThan(0.5);
    expect(m.barMidfootMax).toBeUndefined();
    expect(m.barPathExcursion).toBeUndefined();
  });

  it('omits eyeGazePitch when head landmarks are occluded by bumper plate', () => {
    const syn = generateSyntheticSquat({
      cycles: [{ durationSec: 2.0, hipDrop: 0.2, headVisibility: 0.18 }],
    });
    const rep = detectReps(syn.frames, 'left').reps[0];
    const m = measureRep(syn.frames, syn.barSamples, rep, 'left');
    expect(m.eyeGazePitch).toBeUndefined();
  });

  it('computes heel lift and forward bar drift consistently regardless of facing direction', () => {
    const leftSyn = generateSyntheticSquat({
      facing: 'left',
      cycles: [{ durationSec: 2.0, hipDrop: 0.2, heelLift: 0.04, barDriftForward: 0.06 }],
    });
    const rightSyn = generateSyntheticSquat({
      facing: 'right',
      cycles: [{ durationSec: 2.0, hipDrop: 0.2, heelLift: 0.04, barDriftForward: 0.06 }],
    });
    const mL = measureRep(leftSyn.frames, leftSyn.barSamples, detectReps(leftSyn.frames, 'left').reps[0], 'left');
    const mR = measureRep(rightSyn.frames, rightSyn.barSamples, detectReps(rightSyn.frames, 'left').reps[0], 'left');

    expect(mL.heelLiftBottom?.value).toBeGreaterThan(0.1);
    expect(mR.heelLiftBottom?.value).toBeGreaterThan(0.1);
    expect(mL.barMidfootMean?.value).toBeGreaterThan(0.1);
    expect(mR.barMidfootMean?.value).toBeGreaterThan(0.1);
  });
});
