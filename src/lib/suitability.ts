import type { FramePose, Landmark, Side, SuitabilityIssue, SuitabilityReport } from './types';
import { median } from './smoothing';

const MIN_PERSON_FRAME_RATIO = 0.1;
const MIN_FOOT_FRAME_RATIO = 0.7;
const MIN_SQUAT_EXCURSION_LEG_RATIO = 0.12;
const MAX_SIDE_VIEW_WIDTH_TO_HEIGHT_RATIO = 0.45;

function getPersonBounds(
  landmarks: FramePose['landmarks']
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const points = [
    landmarks.left_shoulder,
    landmarks.right_shoulder,
    landmarks.left_hip,
    landmarks.right_hip,
    landmarks.left_knee,
    landmarks.right_knee,
    landmarks.left_ankle,
    landmarks.right_ankle,
  ].filter((point): point is Landmark => point !== undefined && point.visibility >= 0.35);
  const hasUpperBody = Boolean(
    (landmarks.left_shoulder || landmarks.right_shoulder) &&
    (landmarks.left_hip || landmarks.right_hip)
  );
  const hasLowerBody = Boolean(
    (landmarks.left_knee || landmarks.right_knee) &&
    (landmarks.left_ankle || landmarks.right_ankle)
  );
  if (points.length < 4 || !hasUpperBody || !hasLowerBody) return null;
  return {
    minX: Math.min(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxX: Math.max(...points.map((point) => point.x)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

function hasDistinctPeople(frame: FramePose): 'distinct' | 'ambiguous' | 'single' {
  if (frame.personCount <= 1) return 'single';
  const candidates = frame.allPersonLandmarks;
  if (!candidates || candidates.length < 2) return 'ambiguous';
  const bounds = candidates.map(getPersonBounds);
  const boxHeights = bounds.flatMap((box) =>
    box ? [(box.maxY - box.minY) * frame.height] : []
  );
  const personHeightPx = boxHeights.length > 0 ? Math.max(...boxHeights) : 0;
  if (personHeightPx <= 0) return 'ambiguous';
  let duplicatePairs = 0;
  let ambiguousPairs = 0;
  let pairCount = 0;

  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      pairCount++;
      const a = bounds[i];
      const b = bounds[j];
      const similarPose = haveNearIdenticalLandmarks(
        candidates[i],
        candidates[j],
        frame.width,
        frame.height,
        personHeightPx
      );

      if (similarPose && (!a || !b || boxesNearlyCoincide(a, b, frame.width, frame.height))) {
        duplicatePairs++;
        continue;
      }

      if (!a || !b) {
        ambiguousPairs++;
        continue;
      }

      const centerDistance = Math.hypot(
        (((a.minX + a.maxX) - (b.minX + b.maxX)) / 2) * frame.width,
        (((a.minY + a.maxY) - (b.minY + b.maxY)) / 2) * frame.height
      );
      const aHeight = (a.maxY - a.minY) * frame.height;
      const bHeight = (b.maxY - b.minY) * frame.height;
      const intersectionWidth = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
      const intersectionHeight = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
      const intersectionArea = intersectionWidth * intersectionHeight;
      const areaA = (a.maxX - a.minX) * (a.maxY - a.minY);
      const areaB = (b.maxX - b.minX) * (b.maxY - b.minY);
      const unionArea = areaA + areaB - intersectionArea;
      const overlap = unionArea > 0 ? intersectionArea / unionArea : 0;
      const sizeRatio = Math.min(aHeight, bHeight) / Math.max(aHeight, bHeight);
      if (centerDistance > Math.max(aHeight, bHeight) * 0.45 && overlap < 0.35 && sizeRatio > 0.5) {
        return 'distinct';
      }
      ambiguousPairs++;
    }
  }
  if (ambiguousPairs > 0) return 'ambiguous';
  return duplicatePairs === pairCount ? 'single' : 'ambiguous';
}

function haveNearIdenticalLandmarks(
  first: NonNullable<FramePose['allPersonLandmarks']>[number],
  second: NonNullable<FramePose['allPersonLandmarks']>[number],
  width: number,
  height: number,
  personHeightPx: number
): boolean {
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
  const distances = keys.flatMap((key) => {
    const a = first[key];
    const b = second[key];
    return a && b && a.visibility >= 0.35 && b.visibility >= 0.35
      ? [Math.hypot((a.x - b.x) * width, (a.y - b.y) * height)]
      : [];
  });
  if (distances.length < 4) return false;
  return median(distances) / Math.max(1, personHeightPx) <= 0.03;
}

function boxesNearlyCoincide(
  a: NonNullable<ReturnType<typeof getPersonBounds>>,
  b: NonNullable<ReturnType<typeof getPersonBounds>>,
  width: number,
  height: number
): boolean {
  const intersectionWidth = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const intersectionHeight = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  const intersectionArea = intersectionWidth * intersectionHeight;
  const areaA = (a.maxX - a.minX) * (a.maxY - a.minY);
  const areaB = (b.maxX - b.minX) * (b.maxY - b.minY);
  const unionArea = areaA + areaB - intersectionArea;
  const overlap = unionArea > 0 ? intersectionArea / unionArea : 0;
  const aHeight = (a.maxY - a.minY) * height;
  const bHeight = (b.maxY - b.minY) * height;
  const centerDistance = Math.hypot(
    (((a.minX + a.maxX) - (b.minX + b.maxX)) / 2) * width,
    (((a.minY + a.maxY) - (b.minY + b.maxY)) / 2) * height
  );
  return (
    overlap >= 0.8 &&
    centerDistance / Math.max(aHeight, bHeight) <= 0.1 &&
    Math.min(aHeight, bHeight) / Math.max(aHeight, bHeight) >= 0.9
  );
}

export function assessSuitability(
  frames: FramePose[],
  side: Side,
  barConfirmed?: boolean
): SuitabilityReport {
  const issues: SuitabilityIssue[] = [];

  if (frames.length === 0) {
    return {
      status: 'refused',
      issues: [{
        code: 'no_person',
        severity: 'refuse',
        message: 'No decoded pose frames are available, so a person cannot be confirmed.',
      }],
    };
  }

  const personFrames = frames.filter((frame) => frame.personCount > 0);
  if (personFrames.length < Math.max(1, Math.ceil(frames.length * MIN_PERSON_FRAME_RATIO))) {
    issues.push({
      code: 'no_person',
      severity: 'refuse',
      message: `A person was detected in only ${personFrames.length} of ${frames.length} sampled frames; pose measurements are not reliable.`,
      evidence: `Frame ${frames[0].frameIndex} at ${frames[0].timestampMs} ms`,
    });
  }

  const multiPersonFrames = frames.filter((frame) => hasDistinctPeople(frame) === 'distinct');
  const ambiguousPersonFrames = frames.filter((frame) => hasDistinctPeople(frame) === 'ambiguous');
  const multiplePersonThreshold = Math.max(2, Math.ceil(frames.length * 0.05));
  if (multiPersonFrames.length >= multiplePersonThreshold) {
    const first = multiPersonFrames[0];
    issues.push({
      code: 'multiple_people',
      severity: 'refuse',
      message: `More than one person was detected in ${multiPersonFrames.length} sampled frames.`,
      evidence: `First occurrence: frame ${first.frameIndex} at ${first.timestampMs} ms`,
    });
  } else if (ambiguousPersonFrames.length >= multiplePersonThreshold) {
    const first = ambiguousPersonFrames[0];
    issues.push({
      code: 'person_count_uncertain',
      severity: 'downgrade',
      message: 'The pose model returned overlapping candidates in some frames; available image evidence does not establish an additional person, so the automated person count remains uncertain.',
      evidence: `Ambiguous candidates appeared in ${ambiguousPersonFrames.length} of ${frames.length} frames; first at frame ${first.frameIndex} (${first.timestampMs} ms).`,
    });
  }

  const usableFeet = frames.filter((frame) => {
    const heel = frame.landmarks[`${side}_heel`];
    const toe = frame.landmarks[`${side}_foot_index`];
    return Boolean(heel && toe && heel.visibility >= 0.35 && toe.visibility >= 0.35);
  });
  if (usableFeet.length / frames.length < MIN_FOOT_FRAME_RATIO) {
    issues.push({
      code: 'cropped_feet',
      severity: 'refuse',
      message: `Heel and toe landmarks are both visible in only ${usableFeet.length} of ${frames.length} sampled frames; the feet may be cropped or obscured.`,
      evidence: 'Feet coverage uses the locked camera-facing side.',
    });
  }

  const viewRatios: number[] = [];
  for (const frame of frames) {
    const leftShoulder = frame.landmarks.left_shoulder;
    const rightShoulder = frame.landmarks.right_shoulder;
    const leftHip = frame.landmarks.left_hip;
    const rightHip = frame.landmarks.right_hip;
    if (
      !leftShoulder || !rightShoulder || !leftHip || !rightHip ||
      Math.min(
        leftShoulder.visibility,
        rightShoulder.visibility,
        leftHip.visibility,
        rightHip.visibility
      ) < 0.4
    ) {
      continue;
    }

    const torsoHeight = Math.max(
      0.05,
      Math.hypot(
        ((leftShoulder.x + rightShoulder.x - leftHip.x - rightHip.x) / 2) * frame.width,
        ((leftShoulder.y + rightShoulder.y - leftHip.y - rightHip.y) / 2) * frame.height
      )
    );
    const shoulderWidth = Math.hypot(
      (leftShoulder.x - rightShoulder.x) * frame.width,
      (leftShoulder.y - rightShoulder.y) * frame.height
    );
    const hipWidth = Math.hypot(
      (leftHip.x - rightHip.x) * frame.width,
      (leftHip.y - rightHip.y) * frame.height
    );
    viewRatios.push(Math.max(shoulderWidth, hipWidth) / torsoHeight);
  }

  if (viewRatios.length < Math.max(3, Math.ceil(frames.length * 0.1))) {
    issues.push({
      code: 'angled_or_front_view',
      severity: 'downgrade',
      message: 'The camera angle cannot be verified because too few paired shoulder and hip landmarks are visible.',
      evidence: `${viewRatios.length} of ${frames.length} frames had usable bilateral landmarks.`,
    });
  } else {
    const viewRatio = median(viewRatios);
    if (viewRatio > MAX_SIDE_VIEW_WIDTH_TO_HEIGHT_RATIO) {
      issues.push({
        code: 'angled_or_front_view',
        severity: 'refuse',
        message: `Bilateral shoulder/hip separation is ${viewRatio.toFixed(2)} torso heights, above the ${MAX_SIDE_VIEW_WIDTH_TO_HEIGHT_RATIO} side-view screening limit.`,
        evidence: 'Measured from paired pose landmarks across the sampled frames.',
      });
    }
  }

  const legLengths: number[] = [];
  const hipYs: number[] = [];
  for (const frame of frames) {
    const hip = frame.landmarks[`${side}_hip`];
    const knee = frame.landmarks[`${side}_knee`];
    const ankle = frame.landmarks[`${side}_ankle`];
    if (!hip || !knee || !ankle || Math.min(hip.visibility, knee.visibility, ankle.visibility) < 0.35) {
      continue;
    }
    legLengths.push(
      Math.hypot((hip.x - knee.x) * frame.width, (hip.y - knee.y) * frame.height) +
      Math.hypot((knee.x - ankle.x) * frame.width, (knee.y - ankle.y) * frame.height)
    );
    hipYs.push(hip.y * frame.height);
  }
  if (
    legLengths.length > 0 &&
    (Math.max(...hipYs) - Math.min(...hipYs)) / median(legLengths) < MIN_SQUAT_EXCURSION_LEG_RATIO
  ) {
    issues.push({
      code: 'not_a_squat',
      severity: 'refuse',
      message: 'Hip vertical movement is below the minimum motion used to recognize a squat in this clip.',
      evidence: `${hipYs.length} frames contributed hip, knee, and ankle landmarks.`,
    });
  }

  if (barConfirmed === false) {
    issues.push({
      code: 'no_bar',
      severity: 'refuse',
      message: 'A barbell could not be confirmed in the video.',
    });
  }

  const medianVisibility = (key: string): number => {
    const values = frames
      .map((frame) => frame.landmarks[`${side}_${key}` as keyof typeof frame.landmarks]?.visibility)
      .filter((value): value is number => typeof value === 'number');
    return values.length > 0 ? median(values) : 0;
  };
  if (medianVisibility('shoulder') < 0.4) {
    issues.push({
      code: 'shoulder_occluded',
      severity: 'downgrade',
      message: 'The camera-facing shoulder is low-visibility; upper-body measurements may be unavailable or estimated.',
      evidence: `Median shoulder visibility: ${medianVisibility('shoulder').toFixed(2)}.`,
    });
  }
  const headVisibility = Math.max(medianVisibility('ear'), medianVisibility('nose'));
  if (headVisibility < 0.4) {
    issues.push({
      code: 'head_occluded',
      severity: 'downgrade',
      message: 'Head landmarks are low-visibility; gaze-related measurements cannot be trusted.',
      evidence: `Best median ear/nose visibility: ${headVisibility.toFixed(2)}.`,
    });
  }

  const frontRackFrames: number[] = [];
  for (const frame of frames) {
    const shoulder = frame.landmarks[`${side}_shoulder`];
    const hip = frame.landmarks[`${side}_hip`];
    const elbow = frame.landmarks[`${side}_elbow`];
    const wrist = frame.landmarks[`${side}_wrist`];
    const heel = frame.landmarks[`${side}_heel`];
    const toe = frame.landmarks[`${side}_foot_index`];
    if (
      !shoulder || !hip || !elbow || !wrist || !heel || !toe ||
      Math.min(shoulder.visibility, hip.visibility, elbow.visibility, wrist.visibility) < 0.55
    ) {
      continue;
    }

    const facingDir = toe.x >= heel.x ? 1 : -1;
    const torsoLength = Math.max(
      1,
      Math.hypot(
        (shoulder.x - hip.x) * frame.width,
        (shoulder.y - hip.y) * frame.height
      )
    );
    const elbowAhead = (elbow.x - shoulder.x) * frame.width * facingDir;
    const wristAhead = (wrist.x - shoulder.x) * frame.width * facingDir;
    const elbowRaised = elbow.y * frame.height < shoulder.y * frame.height + torsoLength * 0.05;
    if (elbowAhead > -torsoLength * 0.05 && wristAhead > torsoLength * 0.15 && elbowRaised) {
      frontRackFrames.push(frame.frameIndex);
    }
  }
  if (frontRackFrames.length >= 3 && frontRackFrames.length / frames.length >= 0.2) {
    issues.push({
      code: 'front_squat_suspected',
      severity: 'downgrade',
      message: 'Visible near-side elbow and wrist positions resemble a forward front-rack setup. Confirm this is a back squat before applying back-squat criteria.',
      evidence: `Front-rack-like geometry appeared in ${frontRackFrames.length} sampled frames; first at frame ${frontRackFrames[0]}.`,
    });
  }

  return {
    status: issues.some((issue) => issue.severity === 'refuse')
      ? 'refused'
      : issues.length > 0
        ? 'downgraded'
        : 'ok',
    issues,
  };
}
