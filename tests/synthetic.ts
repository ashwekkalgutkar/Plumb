import type { BarSample, FramePose, Landmark, PoseLandmarkName } from '@/lib/types';

export interface SyntheticSquatSpec {
  fps?: number;
  width?: number;
  height?: number;
  facing?: 'left' | 'right';
  side?: 'left' | 'right';
  /** Each entry describes one squat cycle. */
  cycles: Array<{
    durationSec: number;
    /** Vertical drop of hip in normalized image coords (0.18 = full squat, 0.06 = partial). */
    hipDrop: number;
    /** Horizontal drift of hip during segment (0.25 = walkout/racking). */
    hipWalkX?: number;
    /** Extra hipY below kneeY at bottom (+ = below parallel, - = high). */
    bottomHipMinusKnee?: number;
    /** Back angle at bottom in degrees vs floor. */
    bottomBackAngleDeg?: number;
    /** Change in back angle at 30% ascent (+ = chest rises first). */
    ascentBackDeltaDeg?: number;
    /** Heel lift at bottom (normalized image Y upward). */
    heelLift?: number;
    /** Bar horizontal drift forward at bottom (normalized X * facingDir). */
    barDriftForward?: number;
    /** Visibility of shoulder landmark (0.2 = occluded by plate). */
    shoulderVisibility?: number;
    /** Visibility of head landmarks (0.2 = occluded by plate). */
    headVisibility?: number;
    /** Mark bar lost for a fraction of frames in this cycle. */
    barLostMiddle?: boolean;
  }>;
  leadingStandSec?: number;
  trailingStandSec?: number;
  trailingIncompleteDrop?: number;
}

function makeLm(x: number, y: number, vis = 0.95): Landmark {
  return { x, y, z: 0, visibility: vis, observed: vis >= 0.55 };
}

export function generateSyntheticSquat(spec: SyntheticSquatSpec): {
  frames: FramePose[];
  barSamples: BarSample[];
} {
  const fps = spec.fps ?? 20;
  const w = spec.width ?? 720;
  const h = spec.height ?? 1280;
  const facingDir = (spec.facing ?? 'left') === 'left' ? -1 : 1;
  const side = spec.side ?? 'left';

  const frames: FramePose[] = [];
  const barSamples: BarSample[] = [];
  let frameIndex = 0;

  const standHipX = 0.55;
  const standHipY = 0.44;
  const heelX = 0.50;
  const footLenNorm = 0.14; // normalized X
  const toeX = heelX + facingDir * footLenNorm;
  const midfootX = (heelX + toeX) / 2;
  const groundY = 0.84;

  const pushFrame = (
    p: {
      hipX: number;
      hipY: number;
      kneeX: number;
      kneeY: number;
      shoulderX: number;
      shoulderY: number;
      heelY: number;
      barX: number;
      barY: number;
      barLost?: boolean;
      shoulderVis?: number;
      headVis?: number;
      personCount?: number;
    },
    tMs: number
  ) => {
    const lms: Partial<Record<PoseLandmarkName, Landmark>> = {
      [`${side}_hip`]: makeLm(p.hipX, p.hipY, 0.95),
      [`${side}_knee`]: makeLm(p.kneeX, p.kneeY, 0.95),
      [`${side}_ankle`]: makeLm(heelX + facingDir * 0.03, groundY - 0.04, 0.95),
      [`${side}_heel`]: makeLm(heelX, p.heelY, 0.92),
      [`${side}_foot_index`]: makeLm(toeX, groundY, 0.92),
      [`${side}_shoulder`]: makeLm(p.shoulderX, p.shoulderY, p.shoulderVis ?? 0.9),
      [`${side}_ear`]: makeLm(p.shoulderX + facingDir * 0.01, p.shoulderY - 0.06, p.headVis ?? 0.9),
      nose: makeLm(p.shoulderX + facingDir * 0.05, p.shoulderY - 0.04, p.headVis ?? 0.9),
    };

    // Provide weak opposite-side landmarks so side selection clearly chooses `side`
    const opp = side === 'left' ? 'right' : 'left';
    lms[`${opp}_hip`] = makeLm(p.hipX + 0.01, p.hipY, 0.3);
    lms[`${opp}_knee`] = makeLm(p.kneeX + 0.01, p.kneeY, 0.3);
    lms[`${opp}_ankle`] = makeLm(heelX + 0.01, groundY - 0.04, 0.3);

    frames.push({
      frameIndex,
      timestampMs: Math.round(tMs),
      width: w,
      height: h,
      landmarks: lms,
      personCount: p.personCount ?? 1,
    });

    barSamples.push({
      frameIndex,
      timestampMs: Math.round(tMs),
      x: p.barX,
      y: p.barY,
      confidence: p.barLost ? 0.15 : 0.92,
      lost: Boolean(p.barLost),
      source: frameIndex === 0 ? 'user_seed' : 'tracked',
    });

    frameIndex++;
  };

  let curTimeMs = 0;
  const dtMs = 1000 / fps;

  const pushStanding = (sec: number) => {
    const n = Math.max(1, Math.round(sec * fps));
    for (let i = 0; i < n; i++) {
      pushFrame(
        {
          hipX: standHipX,
          hipY: standHipY,
          kneeX: midfootX,
          kneeY: 0.64,
          shoulderX: midfootX,
          shoulderY: 0.25,
          heelY: groundY,
          barX: midfootX,
          barY: 0.25,
        },
        curTimeMs
      );
      curTimeMs += dtMs;
    }
  };

  pushStanding(spec.leadingStandSec ?? 0.5);

  for (const c of spec.cycles) {
    const n = Math.max(6, Math.round(c.durationSec * fps));
    const torsoLenPx = 0.19 * h;
    const targetBackDeg = c.bottomBackAngleDeg ?? 45;
    const deltaAscentDeg = c.ascentBackDeltaDeg ?? 0;

    for (let i = 0; i < n; i++) {
      const u = i / (n - 1); // 0..1 across cycle
      // Smooth bell phase: 0 at start/end, 1 at bottom (u=0.5)
      const depthPhase = 0.5 - 0.5 * Math.cos(u * 2 * Math.PI);
      const hipY = standHipY + c.hipDrop * depthPhase;
      const hipX = standHipX + (c.hipWalkX ?? 0) * u - facingDir * 0.08 * depthPhase;

      const kneeYAtBottom = hipY - (c.bottomHipMinusKnee ?? 0.03);
      const kneeY = 0.64 + (kneeYAtBottom - 0.64) * depthPhase;
      const kneeX = midfootX + facingDir * 0.1 * depthPhase;

      // Interpolate torso angle from ~88 deg standing to targetBackDeg at bottom
      let backDeg = 88 + (targetBackDeg - 88) * depthPhase;
      if (u > 0.5 && u < 0.8) {
        // Early ascent bump simulates chest rising first (+) or hips rising fast (-)
        const ascentU = (u - 0.5) / 0.3;
        backDeg += deltaAscentDeg * Math.sin(ascentU * Math.PI * 0.5);
      }

      const rad = (backDeg * Math.PI) / 180;
      const shoulderX = hipX + facingDir * ((Math.cos(rad) * torsoLenPx) / w);
      const shoulderY = hipY - (Math.sin(rad) * torsoLenPx) / h;

      const heelY = groundY - (c.heelLift ?? 0) * depthPhase;
      const barX = midfootX + facingDir * (c.barDriftForward ?? 0) * depthPhase;
      const barY = shoulderY;
      const barLost = Boolean(c.barLostMiddle && u > 0.38 && u < 0.62);

      pushFrame(
        {
          hipX,
          hipY,
          kneeX,
          kneeY,
          shoulderX,
          shoulderY,
          heelY,
          barX,
          barY,
          barLost,
          shoulderVis: c.shoulderVisibility ?? 0.9,
          headVis: c.headVisibility ?? 0.9,
        },
        curTimeMs
      );
      curTimeMs += dtMs;
    }
  }

  if (spec.trailingIncompleteDrop) {
    const n = 12;
    for (let i = 0; i < n; i++) {
      const p = i / (n - 1);
      const hipY = standHipY + spec.trailingIncompleteDrop * p;
      pushFrame(
        {
          hipX: standHipX,
          hipY,
          kneeX: midfootX,
          kneeY: 0.64,
          shoulderX: midfootX,
          shoulderY: 0.25 + spec.trailingIncompleteDrop * p,
          heelY: groundY,
          barX: midfootX,
          barY: 0.25 + spec.trailingIncompleteDrop * p,
        },
        curTimeMs
      );
      curTimeMs += dtMs;
    }
  } else {
    pushStanding(spec.trailingStandSec ?? 0.5);
  }

  return { frames, barSamples };
}
