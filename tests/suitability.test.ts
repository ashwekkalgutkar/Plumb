import { describe, expect, it } from 'vitest';
import { assessSuitability } from '@/lib/suitability';
import { generateSyntheticSquat } from './synthetic';

describe('assessSuitability', () => {
  it('accepts a clear side-view squat when the bar is confirmed', () => {
    const { frames } = generateSyntheticSquat({
      cycles: [{ durationSec: 2.2, hipDrop: 0.2 }],
    });
    const sideViewFrames = frames.map((frame) => ({
      ...frame,
      landmarks: {
        ...frame.landmarks,
        right_hip: {
          ...frame.landmarks.left_hip!,
          x: frame.landmarks.left_hip!.x + 0.002,
        },
        right_shoulder: {
          ...frame.landmarks.left_shoulder!,
          x: frame.landmarks.left_shoulder!.x + 0.002,
        },
      },
    }));

    expect(assessSuitability(sideViewFrames, 'left', true)).toEqual({ status: 'ok', issues: [] });
  });

  it('refuses clips with no person, multiple people, or no confirmed bar', () => {
    const { frames } = generateSyntheticSquat({
      cycles: [{ durationSec: 2.2, hipDrop: 0.2 }],
    });

    const noPerson = frames.map((frame) => ({ ...frame, personCount: 0 }));
    const multiplePeople = frames.map((frame) => {
      const shift = (point: typeof frame.landmarks.left_hip) =>
        point ? { ...point, x: Math.min(0.99, point.x + 0.45) } : undefined;
      const secondPerson = {
        left_shoulder: shift(frame.landmarks.left_shoulder),
        right_shoulder: shift(frame.landmarks.right_shoulder),
        left_hip: shift(frame.landmarks.left_hip),
        right_hip: shift(frame.landmarks.right_hip),
        left_knee: shift(frame.landmarks.left_knee),
        right_knee: shift(frame.landmarks.right_knee),
        left_ankle: shift(frame.landmarks.left_ankle),
        right_ankle: shift(frame.landmarks.right_ankle),
      };
      return {
        ...frame,
        personCount: 2,
        allPersonLandmarks: [frame.landmarks, secondPerson],
      };
    });

    expect(assessSuitability(noPerson, 'left').issues.some((issue) => issue.code === 'no_person')).toBe(true);
    expect(
      assessSuitability(multiplePeople, 'left').issues.some((issue) => issue.code === 'multiple_people')
    ).toBe(true);
    expect(assessSuitability(frames, 'left', false).issues.some((issue) => issue.code === 'no_bar')).toBe(true);
  });

  it('refuses when the feet are not visible for most sampled frames', () => {
    const { frames } = generateSyntheticSquat({
      cycles: [{ durationSec: 2.2, hipDrop: 0.2 }],
    });
    const cropped = frames.map((frame) => {
      const landmarks = { ...frame.landmarks };
      delete landmarks.left_heel;
      delete landmarks.left_foot_index;
      return { ...frame, landmarks };
    });

    expect(assessSuitability(cropped, 'left').issues.some((issue) => issue.code === 'cropped_feet')).toBe(true);
  });

  it('downgrades when visible wrist and elbow geometry resembles a front rack', () => {
    const { frames } = generateSyntheticSquat({
      cycles: [{ durationSec: 2.2, hipDrop: 0.2 }],
    });
    const frontRack = frames.map((frame) => {
      const shoulder = frame.landmarks.left_shoulder!;
      return {
        ...frame,
        landmarks: {
          ...frame.landmarks,
          right_shoulder: { ...shoulder, x: shoulder.x + 0.002 },
          right_hip: { ...frame.landmarks.left_hip!, x: frame.landmarks.left_hip!.x + 0.002 },
          left_elbow: { ...shoulder, x: shoulder.x - 0.07, y: shoulder.y - 0.02 },
          left_wrist: { ...shoulder, x: shoulder.x - 0.12, y: shoulder.y - 0.02 },
        },
      };
    });

    const report = assessSuitability(frontRack, 'left', true);
    expect(report.status).toBe('downgraded');
    expect(report.issues.some((issue) => issue.code === 'front_squat_suspected')).toBe(true);
  });

  it('refuses a clearly front-facing view and clips without squat motion', () => {
    const { frames } = generateSyntheticSquat({
      cycles: [{ durationSec: 2.2, hipDrop: 0.2 }],
    });
    const frontView = frames.map((frame) => ({
      ...frame,
      landmarks: {
        ...frame.landmarks,
        right_shoulder: {
          ...frame.landmarks.left_shoulder!,
          x: frame.landmarks.left_shoulder!.x + 0.2,
          visibility: 0.95,
        },
        right_hip: {
          ...frame.landmarks.left_hip!,
          x: frame.landmarks.left_hip!.x + 0.2,
          visibility: 0.95,
        },
      },
    }));
    const notSquat = generateSyntheticSquat({
      cycles: [{ durationSec: 2.2, hipDrop: 0.01 }],
    });

    expect(
      assessSuitability(frontView, 'left').issues.some(
        (issue) => issue.code === 'angled_or_front_view' && issue.severity === 'refuse'
      )
    ).toBe(true);
    expect(
      assessSuitability(notSquat.frames, 'left').issues.some(
        (issue) => issue.code === 'not_a_squat' && issue.severity === 'refuse'
      )
    ).toBe(true);
  });

  it('ignores duplicate poses and downgrades overlapping but distinct candidates', () => {
    const { frames } = generateSyntheticSquat({
      cycles: [{ durationSec: 2.2, hipDrop: 0.2 }],
    });
    const overlappingCandidates = frames.map((frame) => ({
      ...frame,
      personCount: 2,
      allPersonLandmarks: [frame.landmarks, frame.landmarks],
    }));
    const shiftedCandidates = frames.map((frame) => {
      const secondPose = { ...frame.landmarks };
      const keys = [
        'left_shoulder',
        'right_shoulder',
        'left_hip',
        'right_hip',
        'left_knee',
        'right_knee',
        'left_ankle',
        'right_ankle',
      ] as const;
      for (const key of keys) {
        const point = secondPose[key];
        if (point) secondPose[key] = { ...point, x: point.x + 0.04 };
      }
      return {
        ...frame,
        personCount: 2,
        allPersonLandmarks: [frame.landmarks, secondPose],
      };
    });

    const duplicates = assessSuitability(overlappingCandidates, 'left');
    expect(duplicates.issues.some((issue) => issue.code === 'multiple_people')).toBe(false);

    const ambiguous = assessSuitability(shiftedCandidates, 'left');
    expect(ambiguous.status).toBe('downgraded');
    expect(ambiguous.issues.some((issue) => issue.code === 'person_count_uncertain' && issue.severity === 'downgrade')).toBe(true);
    expect(ambiguous.issues.some((issue) => issue.code === 'multiple_people')).toBe(false);
    expect(
      ambiguous.issues.find((issue) => issue.code === 'person_count_uncertain')?.message
    ).toContain('does not establish an additional person');
  });
});
