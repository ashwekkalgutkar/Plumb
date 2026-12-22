'use client';

import type { RepSegment } from '@/lib/types';

interface RepTimelineProps {
  reps: RepSegment[];
  activeRepNumber: number | null;
  onActiveRepChange: (repNumber: number) => void;
  currentMs: number;
  onSeek: (timestampMs: number) => void;
  compareEnabled: boolean;
  onCompareEnabledChange: (enabled: boolean) => void;
  compareRepNumber: number | null;
  onCompareRepChange: (repNumber: number) => void;
  compareUnavailableReason: string | null;
}

function seconds(timestampMs: number): string {
  return `${(timestampMs / 1000).toFixed(2)} s`;
}

export function RepTimeline({
  reps,
  activeRepNumber,
  onActiveRepChange,
  currentMs,
  onSeek,
  compareEnabled,
  onCompareEnabledChange,
  compareRepNumber,
  onCompareRepChange,
  compareUnavailableReason,
}: RepTimelineProps) {
  const activeRep = reps.find((rep) => rep.repNumber === activeRepNumber) ?? reps[0];
  if (!activeRep) return null;

  const sliderValue = Math.min(activeRep.endMs, Math.max(activeRep.startMs, currentMs));
  const sliderMax = Math.max(activeRep.startMs + 1, activeRep.endMs);

  return (
    <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
      <div className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
        Rep timeline
      </div>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <label className="text-xs font-medium text-[var(--ink)]">
          Focus rep
          <select
            aria-label="Rep timeline focus"
            value={activeRep.repNumber}
            onChange={(event) => onActiveRepChange(Number(event.currentTarget.value))}
            className="mt-1 block w-full rounded-sm border border-[var(--rule-strong)] bg-[var(--paper)] px-2 py-2 font-mono-num text-xs"
          >
            {reps.map((rep) => (
              <option key={rep.repNumber} value={rep.repNumber}>
                Rep {rep.repNumber}
              </option>
            ))}
          </select>
        </label>
        <div className="self-end font-mono-num text-xs text-[var(--ink-muted)]">
          {seconds(activeRep.startMs)} → {seconds(activeRep.endMs)} · bottom{' '}
          {seconds(activeRep.bottomMs)}
        </div>
      </div>

      <label className="mt-4 block text-xs font-medium text-[var(--ink)]">
        Scrub selected rep
        <input
          type="range"
          min={activeRep.startMs}
          max={sliderMax}
          step={10}
          value={sliderValue}
          aria-label={`Scrub rep ${activeRep.repNumber} timeline`}
          onChange={(event) => onSeek(Number(event.currentTarget.value))}
          className="mt-2 block h-2 w-full cursor-pointer accent-[#16181D]"
        />
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        {(
          [
            ['Start', activeRep.startMs],
            ['Bottom', activeRep.bottomMs],
            ['Finish', activeRep.endMs],
          ] as const
        ).map(([label, timestampMs]) => (
          <button
            key={label}
            type="button"
            onClick={() => onSeek(timestampMs)}
            className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper)] px-2.5 py-1.5 font-mono-num text-[11px] text-[var(--ink)] hover:border-[var(--ink)]"
          >
            {label} · {seconds(timestampMs)}
          </button>
        ))}
      </div>

      {reps.length > 1 ? (
        <div className="mt-4 border-t border-[var(--rule)] pt-4">
          <label className="flex items-center gap-2 text-xs font-medium text-[var(--ink)]">
            <input
              type="checkbox"
              checked={compareEnabled}
              onChange={(event) => onCompareEnabledChange(event.currentTarget.checked)}
              aria-label="Show bottom-aligned rep comparison"
              className="accent-[#16181D]"
            />
            Compare this rep with a ghost overlay
          </label>
          {compareEnabled ? (
            <div className="mt-3">
              <label className="text-xs font-medium text-[var(--ink)]">
                Ghost rep
                <select
                  aria-label="Ghost comparison rep"
                  value={compareRepNumber ?? ''}
                  onChange={(event) => onCompareRepChange(Number(event.currentTarget.value))}
                  className="mt-1 block w-full rounded-sm border border-[var(--rule-strong)] bg-[var(--paper)] px-2 py-2 font-mono-num text-xs"
                >
                  {reps
                    .filter((rep) => rep.repNumber !== activeRep.repNumber)
                    .map((rep) => (
                      <option key={rep.repNumber} value={rep.repNumber}>
                        Rep {rep.repNumber} · bottom {seconds(rep.bottomMs)}
                      </option>
                    ))}
                </select>
              </label>
              <p className="mt-2 text-xs leading-relaxed text-[var(--ink-muted)]">
                Dashed ghost is aligned to the focused rep at the bottom using the camera-facing
                hip landmarks. Scrub within the focused rep to compare movement through its true
                timing.
              </p>
              {compareUnavailableReason ? (
                <p role="status" className="mt-2 text-xs text-[var(--ink-muted)]">
                  Comparison unavailable: {compareUnavailableReason}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
