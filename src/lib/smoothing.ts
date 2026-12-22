/**
 * One-Euro adaptive low-pass filter (Casiez et al., 2012) for jitter reduction
 * while staying responsive during fast squat descent/ascent.
 */
export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private prevX: number | null = null;
  private prevDX = 0;
  private prevT: number | null = null;

  constructor(minCutoff = 1.2, beta = 0.02, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private alpha(dtSec: number, cutoffHz: number): number {
    const tau = 1 / (2 * Math.PI * cutoffHz);
    return 1 / (1 + tau / Math.max(1e-6, dtSec));
  }

  filter(value: number, timestampMs: number): number {
    if (this.prevX === null || this.prevT === null) {
      this.prevX = value;
      this.prevT = timestampMs;
      return value;
    }

    const dtSec = Math.max(1 / 240, (timestampMs - this.prevT) / 1000);
    const dx = (value - this.prevX) / dtSec;
    const aD = this.alpha(dtSec, this.dCutoff);
    const edx = aD * dx + (1 - aD) * this.prevDX;

    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const a = this.alpha(dtSec, cutoff);
    const filtered = a * value + (1 - a) * this.prevX;

    this.prevX = filtered;
    this.prevDX = edx;
    this.prevT = timestampMs;
    return filtered;
  }

  reset(): void {
    this.prevX = null;
    this.prevDX = 0;
    this.prevT = null;
  }
}

export function smoothSeries(
  values: number[],
  timestampsMs: number[],
  minCutoff = 1.2,
  beta = 0.02
): number[] {
  const f = new OneEuroFilter(minCutoff, beta);
  return values.map((v, i) => f.filter(v, timestampsMs[i] ?? i * 33));
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
