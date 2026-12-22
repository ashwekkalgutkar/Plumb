import type { RepSegment } from './types';

export function mapRepPhaseTimestamp(
  timestampMs: number,
  primaryRep: RepSegment,
  comparisonRep: RepSegment
): number | null {
  const primaryDuration = primaryRep.endMs - primaryRep.startMs;
  const comparisonDuration = comparisonRep.endMs - comparisonRep.startMs;
  if (
    !Number.isFinite(timestampMs) ||
    primaryDuration <= 0 ||
    comparisonDuration <= 0 ||
    timestampMs < primaryRep.startMs ||
    timestampMs > primaryRep.endMs
  ) {
    return null;
  }

  const phase = (timestampMs - primaryRep.startMs) / primaryDuration;
  return comparisonRep.startMs + phase * comparisonDuration;
}
