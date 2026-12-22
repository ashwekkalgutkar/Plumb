import type { Point2D } from './types';

export const ACCURACY_SAMPLE_COUNT = 30;
export const ACCURACY_POINT_NAMES = ['hip', 'knee', 'ankle', 'plate'] as const;

export type AccuracyPointName = 'hip' | 'knee' | 'ankle' | 'plate';
export type ManualDepthCall = 'below' | 'not_below' | 'uncertain';

export interface AccuracyAnnotation {
  points: Partial<Record<AccuracyPointName, Point2D>>;
  unavailablePoints?: Partial<Record<AccuracyPointName, true>>;
  depthCall?: ManualDepthCall;
}

export interface AccuracySample {
  sampleNumber: number;
  timestampMs: number;
  estimates: Partial<Record<AccuracyPointName, Point2D>>;
  landmarkVisibility: Partial<Record<'hip' | 'knee' | 'ankle', number>>;
}

export interface PointAccuracyMetric {
  meanPx: number | null;
  medianPx: number | null;
  compared: number;
  estimateUnavailable: number;
  manualUnavailable: number;
  lowVisibility: number;
}

export interface AccuracyReport {
  frameCount: number;
  pointErrors: Record<AccuracyPointName, PointAccuracyMetric>;
  depthAgreement: {
    matches: number;
    disagreements: number;
    compared: number;
    manualUncertain: number;
    estimateUnavailable: number;
    agreementPercent: number | null;
  };
}

export function evenlySpacedAccuracyTimes(durationSec: number): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('Video duration must be a positive finite value.');
  }
  const marginSec = Math.min(0.02, durationSec / 4);
  const startSec = marginSec;
  const endSec = Math.max(startSec, durationSec - marginSec);
  return Array.from({ length: ACCURACY_SAMPLE_COUNT }, (_, index) => {
    const phase = index / (ACCURACY_SAMPLE_COUNT - 1);
    return startSec + phase * (endSec - startSec);
  });
}

export function hasCompleteAccuracyAnnotations(
  samples: AccuracySample[],
  annotations: Record<number, AccuracyAnnotation>
): boolean {
  return (
    samples.length === ACCURACY_SAMPLE_COUNT &&
    samples.every((sample) =>
      isAccuracyAnnotationComplete(annotations[sample.sampleNumber])
    )
  );
}

export function isAccuracyAnnotationComplete(
  annotation: AccuracyAnnotation | undefined
): boolean {
  return (
    annotation?.depthCall !== undefined &&
    ACCURACY_POINT_NAMES.every(
      (pointName) =>
        annotation.points[pointName] !== undefined ||
        annotation.unavailablePoints?.[pointName] === true
    )
  );
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

export function computeAccuracyReport(
  samples: AccuracySample[],
  annotations: Record<number, AccuracyAnnotation>,
  videoWidth: number,
  videoHeight: number
): AccuracyReport {
  const pointNames: AccuracyPointName[] = ['hip', 'knee', 'ankle', 'plate'];
  const errors = new Map<AccuracyPointName, number[]>(
    pointNames.map((pointName) => [pointName, []])
  );
  const estimateUnavailable = new Map<AccuracyPointName, number>(
    pointNames.map((pointName) => [pointName, 0])
  );
  const manualUnavailable = new Map<AccuracyPointName, number>(
    pointNames.map((pointName) => [pointName, 0])
  );
  let depthMatches = 0;
  let depthDisagreements = 0;
  let manualUncertain = 0;
  let depthEstimateUnavailable = 0;

  for (const sample of samples) {
    const annotation = annotations[sample.sampleNumber];
    if (!annotation) continue;

    for (const pointName of pointNames) {
      const manual = annotation.points[pointName];
      const estimate = sample.estimates[pointName];
      if (annotation.unavailablePoints?.[pointName]) {
        manualUnavailable.set(pointName, (manualUnavailable.get(pointName) ?? 0) + 1);
        continue;
      }
      if (!manual) {
        manualUnavailable.set(pointName, (manualUnavailable.get(pointName) ?? 0) + 1);
        continue;
      }
      if (!estimate) {
        estimateUnavailable.set(pointName, (estimateUnavailable.get(pointName) ?? 0) + 1);
        continue;
      }
      const errorPx = Math.hypot(
        (estimate.x - manual.x) * videoWidth,
        (estimate.y - manual.y) * videoHeight
      );
      errors.get(pointName)?.push(errorPx);
    }

    if (annotation.depthCall === 'uncertain') {
      manualUncertain += 1;
      continue;
    }
    if (annotation.depthCall) {
      const hip = sample.estimates.hip;
      const knee = sample.estimates.knee;
      if (!hip || !knee) {
        depthEstimateUnavailable += 1;
      } else {
        const estimatedBelow = hip.y > knee.y;
        if (
          (annotation.depthCall === 'below' && estimatedBelow) ||
          (annotation.depthCall === 'not_below' && !estimatedBelow)
        ) {
          depthMatches += 1;
        } else {
          depthDisagreements += 1;
        }
      }
    }
  }

  const compared = depthMatches + depthDisagreements;
  const metricFor = (pointName: AccuracyPointName): PointAccuracyMetric => {
    const values = errors.get(pointName) ?? [];
    return {
      meanPx:
        values.length > 0
          ? values.reduce((sum, value) => sum + value, 0) / values.length
          : null,
      medianPx: median(values),
      compared: values.length,
      estimateUnavailable: estimateUnavailable.get(pointName) ?? 0,
      manualUnavailable: manualUnavailable.get(pointName) ?? 0,
      lowVisibility:
        pointName === 'plate'
          ? 0
          : samples.filter(
              (sample) =>
                sample.estimates[pointName] !== undefined &&
                (sample.landmarkVisibility[pointName] ?? 0) < 0.55
            ).length,
    };
  };
  const pointErrors: Record<AccuracyPointName, PointAccuracyMetric> = {
    hip: metricFor('hip'),
    knee: metricFor('knee'),
    ankle: metricFor('ankle'),
    plate: metricFor('plate'),
  };

  return {
    frameCount: samples.length,
    pointErrors,
    depthAgreement: {
      matches: depthMatches,
      disagreements: depthDisagreements,
      compared,
      manualUncertain,
      estimateUnavailable: depthEstimateUnavailable,
      agreementPercent: compared > 0 ? (depthMatches / compared) * 100 : null,
    },
  };
}
