import type {
  BarLoadContext,
  MeasurementKey,
  MetricValue,
  RepMeasurements,
  RepSegment,
  RuleDefinition,
  RuleFinding,
  Verdict,
} from './types';

const measurementKeys: Record<MeasurementKey, true> = {
  depthDiff: true,
  barMidfootMean: true,
  barMidfootMax: true,
  barPathExcursion: true,
  backAngleBottom: true,
  ascentBackAngleDelta: true,
  heelLiftBottom: true,
  kneePastToeBottom: true,
  eyeGazePitch: true,
};

function isMeasurementKey(key: string): key is MeasurementKey {
  return Object.prototype.hasOwnProperty.call(measurementKeys, key);
}

function getMeasurement(
  definition: RuleDefinition,
  measurements: RepMeasurements | undefined
): MetricValue | undefined {
  const key = definition.measurementKey;
  if (!measurements || !key || !isMeasurementKey(key)) return undefined;
  return measurements[key];
}

function thresholdVerdict(
  definition: RuleDefinition,
  value: number,
  barLoadContext: BarLoadContext
): Verdict | null {
  const tolerance = definition.ourTolerance;
  if (!tolerance) return null;
  const threshold =
    barLoadContext === 'warmup' && tolerance.warmupValue !== undefined
      ? tolerance.warmupValue
      : tolerance.value;

  switch (tolerance.metric) {
    case 'min':
      return value >= threshold ? 'meets' : 'misses';
    case 'max':
    case 'ascent_max_increase':
      return value <= threshold ? 'meets' : 'misses';
    case 'abs_max':
      return Math.abs(value) <= threshold ? 'meets' : 'misses';
    case 'range':
    case 'advisory_range': {
      const maxValue = tolerance.maxValue;
      if (maxValue === undefined) return null;
      return value >= threshold && value <= maxValue ? 'meets' : 'misses';
    }
  }
}

export function formatTolerance(
  definition: RuleDefinition,
  barLoadContext: BarLoadContext
): string | undefined {
  const tolerance = definition.ourTolerance;
  if (!tolerance) return undefined;
  const threshold =
    barLoadContext === 'warmup' && tolerance.warmupValue !== undefined
      ? tolerance.warmupValue
      : tolerance.value;
  const amount = (value: number) => `${value} ${tolerance.unit}`;

  switch (tolerance.metric) {
    case 'min':
      return `≥ ${amount(threshold)}`;
    case 'max':
    case 'ascent_max_increase':
      return `≤ ${amount(threshold)}`;
    case 'abs_max':
      return `≤ ±${amount(threshold)}`;
    case 'range':
    case 'advisory_range':
      return tolerance.maxValue === undefined
        ? undefined
        : `${amount(threshold)} to ${amount(tolerance.maxValue)}`;
  }
}

function evaluateOne(
  definition: RuleDefinition,
  measurements: RepMeasurements | undefined,
  rep: RepSegment,
  barLoadContext: BarLoadContext
): RuleFinding {
  const metric = getMeasurement(definition, measurements);
  const measurementKeySupported =
    definition.measurementKey !== null &&
    isMeasurementKey(definition.measurementKey);
  const toleranceText = formatTolerance(definition, barLoadContext);
  let verdict: Verdict | null;
  let uncertaintyFlipped = false;
  let reason: string;
  let actionableCue: string;

  if (definition.assessable === 'no' || !measurementKeySupported) {
    verdict = 'cannot_assess';
    reason = definition.feedbackCannotAssess || 'This rule is not assessable from the available side-view measurements.';
    actionableCue = reason;
  } else if (!metric) {
    verdict = 'cannot_assess';
    reason = definition.feedbackCannotAssess || 'The required measurement is unavailable for this rep.';
    actionableCue = reason;
  } else if (
    !Number.isFinite(metric.value) ||
    !Number.isFinite(metric.uncertainty) ||
    metric.uncertainty < 0
  ) {
    verdict = 'cannot_assess';
    reason = 'The measurement value or uncertainty is invalid.';
    actionableCue = reason;
  } else if (!definition.ourTolerance) {
    verdict = 'cannot_assess';
    reason = 'No engineering tolerance is configured, so this measurement is not scored.';
    actionableCue = reason;
  } else if (definition.advisory) {
    verdict = null;
    reason = 'Advisory only; no pass/fail verdict is assigned.';
    actionableCue = 'Use this measurement as context, not as a scored standard.';
  } else {
    const center = thresholdVerdict(definition, metric.value, barLoadContext);
    const low = thresholdVerdict(
      definition,
      metric.value - metric.uncertainty,
      barLoadContext
    );
    const high = thresholdVerdict(
      definition,
      metric.value + metric.uncertainty,
      barLoadContext
    );
    if (!center || !low || !high) {
      verdict = 'cannot_assess';
      reason = 'The configured tolerance does not support a deterministic verdict.';
      actionableCue = reason;
    } else if (low !== center || high !== center) {
      verdict = 'cannot_assess';
      uncertaintyFlipped = true;
      reason = `The verdict changes within the measurement uncertainty (±${metric.uncertainty} ${metric.unit}).`;
      actionableCue = definition.feedbackCannotAssess;
    } else {
      verdict = center;
      reason =
        center === 'meets' ? definition.feedbackMeet : definition.feedbackMiss;
      actionableCue = reason;
    }
  }

  return {
    repNumber: rep.repNumber,
    ruleId: definition.id,
    title: definition.title,
    refPages: definition.refPages,
    verdict,
    advisory: Boolean(definition.advisory),
    ...(metric ? { measurement: metric } : {}),
    ...(toleranceText ? { toleranceText } : {}),
    reason,
    uncertaintyFlipped,
    actionableCue,
    sourceValue: definition.sourceValue,
    evidenceFrame: metric?.evidenceFrame ?? rep.bottomFrame,
    evidenceTimestampMs: metric?.evidenceTimestampMs ?? rep.bottomMs,
  };
}

export function evaluateMeasurements(
  rules: RuleDefinition[],
  measurements: RepMeasurements[],
  reps: RepSegment[],
  barLoadContext: BarLoadContext
): RuleFinding[] {
  const measurementsByRep = new Map(
    measurements.map((measurement) => [measurement.repNumber, measurement])
  );
  const findings: RuleFinding[] = [];
  for (const rep of reps) {
    const measurement = measurementsByRep.get(rep.repNumber);
    for (const definition of rules) {
      if (definition.enabled) {
        findings.push(evaluateOne(definition, measurement, rep, barLoadContext));
      }
    }
  }
  return findings;
}
