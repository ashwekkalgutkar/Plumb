import type {
  BarSample,
  FramePose,
  Landmark,
  MetricValue,
  RepMeasurements,
  RepSegment,
  Side,
} from './types';
import { barLostFractionInWindow } from './barTracker';
import { clamp, median } from './smoothing';

/**
 * Estimate pixel-space landmark uncertainty (normalized fraction of frame height)
 * scaled by (1 - visibility). Observed high-confidence landmarks still carry nonzero
 * joint-to-surface estimation error (~0.015 of image height).
 */
export function landmarkUncertaintyNorm(lm: Landmark | undefined): number {
  if (!lm) return 0.08;
  const baseError = 0.012; // MediaPipe Heavy joint jitter + clothing/surface proxy offset
  const visPenalty = Math.max(0, 1 - lm.visibility) * 0.065;
  return baseError + visPenalty;
}

function getStandingBaseline(
  frames: FramePose[],
  rep: RepSegment,
  side: Side
): {
  midfootX: number;
  heelY: number;
  footY: number;
  footLengthPx: number;
  legLengthPx: number;
  facingDir: -1 | 1;
} {
  // Sample standing frames near the start/end of the rep (or fallback to whole rep)
  const w = frames[0]?.width ?? 720;
  const h = frames[0]?.height ?? 1280;

  const standFrames = frames.filter(
    (f) =>
      Math.abs(f.frameIndex - rep.startFrame) <= 6 ||
      Math.abs(f.frameIndex - rep.endFrame) <= 6
  );
  const pool = standFrames.length >= 2 ? standFrames : frames;

  const midfootXs: number[] = [];
  const heelYs: number[] = [];
  const footYs: number[] = [];
  const footLengthsPx: number[] = [];
  const legLengthsPx: number[] = [];
  const facingVotes: number[] = [];

  for (const f of pool) {
    const heel = f.landmarks[`${side}_heel`];
    const toe = f.landmarks[`${side}_foot_index`];
    const ankle = f.landmarks[`${side}_ankle`];
    const knee = f.landmarks[`${side}_knee`];
    const hip = f.landmarks[`${side}_hip`];

    if (heel && toe && heel.visibility >= 0.3 && toe.visibility >= 0.3) {
      midfootXs.push((heel.x + toe.x) / 2);
      heelYs.push(heel.y);
      footYs.push(Math.max(heel.y, toe.y));
      const fl = Math.hypot((toe.x - heel.x) * w, (toe.y - heel.y) * h);
      if (fl > 5) footLengthsPx.push(fl);
      facingVotes.push(toe.x >= heel.x ? 1 : -1);
    }

    if (hip && knee && ankle) {
      const femur = Math.hypot((hip.x - knee.x) * w, (hip.y - knee.y) * h);
      const tibia = Math.hypot((knee.x - ankle.x) * w, (knee.y - ankle.y) * h);
      if (femur + tibia > 20) legLengthsPx.push(femur + tibia);
    }
  }

  const facingSum = facingVotes.reduce((a, b) => a + b, 0);
  const facingDir: -1 | 1 = facingSum >= 0 ? 1 : -1;

  return {
    midfootX: midfootXs.length > 0 ? median(midfootXs) : 0.5,
    heelY: heelYs.length > 0 ? median(heelYs) : 0.9,
    footY: footYs.length > 0 ? median(footYs) : 0.92,
    footLengthPx: footLengthsPx.length > 0 ? median(footLengthsPx) : Math.max(40, w * 0.14),
    legLengthPx: legLengthsPx.length > 0 ? median(legLengthsPx) : Math.max(120, h * 0.32),
    facingDir,
  };
}

/**
 * Pure angle of torso segment vs horizontal floor (0° = horizontal, 90° = vertical).
 */
export function computeBackAngleDeg(
  hip: Landmark,
  shoulder: Landmark,
  width: number,
  height: number
): number {
  const dx = Math.abs(shoulder.x - hip.x) * width;
  const dy = (hip.y - shoulder.y) * height; // positive when shoulder is above hip
  return (Math.atan2(dy, Math.max(1e-4, dx)) * 180) / Math.PI;
}

/**
 * Compute all deterministic biomechanical measurements for a single rep.
 * Zero LLM involvement. All angles use pixel space to stay accurate for portrait or landscape videos.
 */
export function measureRep(
  frames: FramePose[],
  barSamples: BarSample[],
  rep: RepSegment,
  side: Side
): RepMeasurements {
  const byFrame = new Map<number, FramePose>();
  for (const f of frames) byFrame.set(f.frameIndex, f);

  const bottomPose = byFrame.get(rep.bottomFrame) ?? frames[0];
  const w = bottomPose.width;
  const h = bottomPose.height;
  const base = getStandingBaseline(frames, rep, side);

  const repFrames = frames.filter(
    (f) => f.frameIndex >= rep.startFrame && f.frameIndex <= rep.endFrame
  );
  const repBars = barSamples.filter(
    (b) => b.frameIndex >= rep.startFrame && b.frameIndex <= rep.endFrame
  );

  // Average landmark visibility across this rep
  const visKeys = ['shoulder', 'hip', 'knee', 'ankle', 'heel', 'foot_index', 'ear'] as const;
  const landmarkVisibility: Record<string, number> = {};
  for (const k of visKeys) {
    const vals = repFrames
      .map((f) => f.landmarks[`${side}_${k}`]?.visibility)
      .filter((v): v is number => typeof v === 'number');
    landmarkVisibility[k] = vals.length > 0 ? Math.round(median(vals) * 1000) / 1000 : 0;
  }
  const noseVals = repFrames
    .map((f) => f.landmarks.nose?.visibility)
    .filter((v): v is number => typeof v === 'number');
  landmarkVisibility.nose = noseVals.length > 0 ? Math.round(median(noseVals) * 1000) / 1000 : 0;

  const hipB = bottomPose.landmarks[`${side}_hip`];
  const kneeB = bottomPose.landmarks[`${side}_knee`];
  const shoulderB = bottomPose.landmarks[`${side}_shoulder`];
  const heelB = bottomPose.landmarks[`${side}_heel`];
  const toeB = bottomPose.landmarks[`${side}_foot_index`];
  const earB = bottomPose.landmarks[`${side}_ear`];
  const noseB = bottomPose.landmarks.nose;

  // 1. Depth: (hipY - kneeY) in pixels / legLengthPx; positive = hip BELOW knee (ref p. 2, 15)
  let depthDiff: MetricValue | undefined;
  if (hipB && kneeB) {
    const diffPx = (hipB.y - kneeB.y) * h;
    const val = diffPx / base.legLengthPx;
    // Joint-center to surface landmark proxy (shorts crease vs top of patella) adds ~0.035 leg lengths
    const jointErrPx = Math.hypot(
      landmarkUncertaintyNorm(hipB) * h,
      landmarkUncertaintyNorm(kneeB) * h
    );
    const unc = (jointErrPx + base.legLengthPx * 0.025) / base.legLengthPx;
    depthDiff = {
      value: round(val, 3),
      unit: 'leg_lengths',
      uncertainty: round(unc, 3),
      estimated: !hipB.observed || !kneeB.observed || true, // joint centers always proxy surface landmarks (p.2)
      evidenceFrame: bottomPose.frameIndex,
      evidenceTimestampMs: bottomPose.timestampMs,
      geometryNote:
        'Hip joint center vs knee joint center (positive = below parallel). Surface crease/patella offset included in ± uncertainty.',
    };
  }

  // 2. Bar over midfoot & bar path verticality (ref p. 6–8, 9, 11)
  const validBars = repBars.filter((b) => !b.lost);
  const barLostFraction = barLostFractionInWindow(barSamples, rep.startFrame, rep.endFrame);
  let barMidfootMean: MetricValue | undefined;
  let barMidfootMax: MetricValue | undefined;
  let barPathExcursion: MetricValue | undefined;

  if (validBars.length >= Math.max(3, Math.floor(repBars.length * 0.4)) && barLostFraction <= 0.5) {
    const offsets = validBars.map((b) => ({
      b,
      signed: ((b.x - base.midfootX) * w * base.facingDir) / base.footLengthPx,
    }));
    const meanSigned = offsets.reduce((s, o) => s + o.signed, 0) / offsets.length;
    let worst = offsets[0];
    for (const o of offsets) {
      if (Math.abs(o.signed) > Math.abs(worst.signed)) worst = o;
    }

    const avgBarConf = validBars.reduce((s, b) => s + b.confidence, 0) / validBars.length;
    const barErrPx = (0.015 + (1 - avgBarConf) * 0.04) * w;
    const footErrPx = 0.02 * w;
    const offsetUnc = Math.hypot(barErrPx, footErrPx) / base.footLengthPx;

    barMidfootMean = {
      value: round(meanSigned, 3),
      unit: 'foot_lengths',
      uncertainty: round(offsetUnc, 3),
      estimated: avgBarConf < 0.7 || barLostFraction > 0.1,
      evidenceFrame: worst.b.frameIndex,
      evidenceTimestampMs: worst.b.timestampMs,
      geometryNote:
        'Mean horizontal bar offset from midfoot (positive = forward toward toes, negative = behind midfoot).',
    };

    barMidfootMax = {
      value: round(Math.abs(worst.signed), 3),
      unit: 'foot_lengths',
      uncertainty: round(offsetUnc, 3),
      estimated: avgBarConf < 0.7 || barLostFraction > 0.1,
      evidenceFrame: worst.b.frameIndex,
      evidenceTimestampMs: worst.b.timestampMs,
      geometryNote: 'Maximum absolute bar offset from midfoot during the rep.',
    };

    let minBX = Infinity;
    let maxBX = -Infinity;
    for (const b of validBars) {
      if (b.x < minBX) minBX = b.x;
      if (b.x > maxBX) maxBX = b.x;
    }
    const exc = ((maxBX - minBX) * w) / base.footLengthPx;
    barPathExcursion = {
      value: round(exc, 3),
      unit: 'foot_lengths',
      uncertainty: round((barErrPx * Math.SQRT2) / base.footLengthPx, 3),
      estimated: avgBarConf < 0.7 || barLostFraction > 0.1,
      evidenceFrame: worst.b.frameIndex,
      evidenceTimestampMs: worst.b.timestampMs,
      geometryNote: 'Total horizontal bar excursion (max X − min X) normalized by foot length.',
    };
  }

  // 3. Back angle at bottom (ref p. 9, 22, 32, 35) — advisory, degrades if shoulder occluded
  let backAngleBottom: MetricValue | undefined;
  if (hipB && shoulderB) {
    const angleDeg = computeBackAngleDeg(hipB, shoulderB, w, h);
    const torsoPx = Math.max(
      20,
      Math.hypot((shoulderB.x - hipB.x) * w, (shoulderB.y - hipB.y) * h)
    );
    const errPx = Math.hypot(
      landmarkUncertaintyNorm(hipB) * h,
      landmarkUncertaintyNorm(shoulderB) * h
    );
    const uncDeg = clamp(((errPx / torsoPx) * 180) / Math.PI, 2, 25);
    backAngleBottom = {
      value: round(angleDeg, 1),
      unit: 'deg',
      uncertainty: round(uncDeg, 1),
      estimated: !hipB.observed || !shoulderB.observed,
      evidenceFrame: bottomPose.frameIndex,
      evidenceTimestampMs: bottomPose.timestampMs,
      geometryNote:
        !shoulderB.observed
          ? 'Shoulder landmark occluded/low-visibility (e.g., bumper plate); torso line is estimated.'
          : 'Angle of torso segment (hip→shoulder) above horizontal floor.',
    };
  }

  // 4. Hips lead ascent (ref p. 22–23, 35): ΔbackAngle over first ~30% of ascent
  let ascentBackAngleDelta: MetricValue | undefined;
  const ascentFrames = repFrames.filter((f) => f.frameIndex >= rep.bottomFrame);
  if (ascentFrames.length >= 4 && hipB && shoulderB) {
    const targetIdx = Math.min(
      ascentFrames.length - 1,
      Math.max(1, Math.round(ascentFrames.length * 0.3))
    );
    const earlyPose = ascentFrames[targetIdx];
    const hipE = earlyPose.landmarks[`${side}_hip`];
    const shoulderE = earlyPose.landmarks[`${side}_shoulder`];
    if (hipE && shoulderE) {
      const a0 = computeBackAngleDeg(hipB, shoulderB, w, h);
      const a1 = computeBackAngleDeg(hipE, shoulderE, w, h);
      const delta = a1 - a0; // positive => chest rose first (more vertical early)
      const torsoPx = Math.max(
        20,
        Math.hypot((shoulderB.x - hipB.x) * w, (shoulderB.y - hipB.y) * h)
      );
      const combinedErr =
        Math.hypot(
          landmarkUncertaintyNorm(hipB) * h,
          landmarkUncertaintyNorm(shoulderB) * h,
          landmarkUncertaintyNorm(hipE) * h,
          landmarkUncertaintyNorm(shoulderE) * h
        ) * 0.85;
      const uncDeg = clamp(((combinedErr / torsoPx) * 180) / Math.PI, 2.5, 28);
      ascentBackAngleDelta = {
        value: round(delta, 1),
        unit: 'deg',
        uncertainty: round(uncDeg, 1),
        estimated:
          !hipB.observed || !shoulderB.observed || !hipE.observed || !shoulderE.observed,
        evidenceFrame: earlyPose.frameIndex,
        evidenceTimestampMs: earlyPose.timestampMs,
        geometryNote:
          'Change in back angle over first 30% of ascent (+ = chest rose first / more vertical, − = hips rose ahead of chest).',
      };
    }
  }

  // 5. Feet flat / heel lift at bottom (ref p. 22)
  let heelLiftBottom: MetricValue | undefined;
  if (heelB) {
    const liftPx = (base.heelY - heelB.y) * h; // positive = heel moved UP
    const liftNorm = liftPx / base.footLengthPx;
    const errPx = landmarkUncertaintyNorm(heelB) * h * Math.SQRT2;
    heelLiftBottom = {
      value: round(liftNorm, 3),
      unit: 'foot_lengths',
      uncertainty: round(errPx / base.footLengthPx, 3),
      estimated: !heelB.observed,
      evidenceFrame: bottomPose.frameIndex,
      evidenceTimestampMs: bottomPose.timestampMs,
      geometryNote:
        'Heel vertical rise at bottom relative to standing baseline (normalized by foot length).',
    };
  }

  // 6. Knees past toes at bottom (ref p. 22, advisory)
  let kneePastToeBottom: MetricValue | undefined;
  if (kneeB && toeB) {
    const aheadPx = (kneeB.x - toeB.x) * w * base.facingDir;
    const aheadNorm = aheadPx / base.footLengthPx;
    const errPx = Math.hypot(
      landmarkUncertaintyNorm(kneeB) * w,
      landmarkUncertaintyNorm(toeB) * w
    );
    kneePastToeBottom = {
      value: round(aheadNorm, 3),
      unit: 'foot_lengths',
      uncertainty: round(errPx / base.footLengthPx, 3),
      estimated: !kneeB.observed || !toeB.observed,
      evidenceFrame: bottomPose.frameIndex,
      evidenceTimestampMs: bottomPose.timestampMs,
      geometryNote:
        'Horizontal knee position minus toe tip at bottom (positive = knee ahead of toes).',
    };
  }

  // 7. Eye gaze pitch proxy (ref p. 22, 23–26, 32, 35) — low confidence, often occluded
  let eyeGazePitch: MetricValue | undefined;
  if (earB && noseB && earB.visibility >= 0.45 && noseB.visibility >= 0.45) {
    const dx = (noseB.x - earB.x) * w * base.facingDir;
    const dy = (noseB.y - earB.y) * h;
    if (dx > 4) {
      const pitchDeg = (Math.atan2(-dy, dx) * 180) / Math.PI; // negative = looking down
      eyeGazePitch = {
        value: round(pitchDeg, 1),
        unit: 'deg',
        uncertainty: 12,
        estimated: true,
        evidenceFrame: bottomPose.frameIndex,
        evidenceTimestampMs: bottomPose.timestampMs,
        geometryNote: 'Low-confidence head pitch proxy from ear→nose vector.',
      };
    }
  }

  return {
    repNumber: rep.repNumber,
    side,
    midfootX: round(base.midfootX, 4),
    footY: round(base.footY, 4),
    facingDir: base.facingDir,
    footLengthPx: round(base.footLengthPx, 1),
    legLengthPx: round(base.legLengthPx, 1),
    depthDiff,
    barMidfootMean,
    barMidfootMax,
    barPathExcursion,
    backAngleBottom,
    ascentBackAngleDelta,
    heelLiftBottom,
    kneePastToeBottom,
    eyeGazePitch,
    barLostFraction: round(barLostFraction, 3),
    landmarkVisibility,
  };
}

function round(v: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}
