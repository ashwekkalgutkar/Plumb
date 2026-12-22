'use client';

import { useEffect, useRef } from 'react';
import { Check, Loader2 } from 'lucide-react';
import type { FramePose, Side } from '@/lib/types';

export interface ProcessingStepState {
  id: string;
  label: string;
  status: 'pending' | 'active' | 'done' | 'error';
  detail?: string;
}

interface ProcessingStageProps {
  steps: ProcessingStepState[];
  statusMessage: string;
  progressCurrent: number;
  progressTotal: number;
  previewBitmap: ImageBitmap | null;
  previewPose: FramePose | null;
  previewSide: Side;
  error: string | null;
  onCancel: () => void;
}

const BONES: Array<[string, string]> = [
  ['shoulder', 'hip'],
  ['hip', 'knee'],
  ['knee', 'ankle'],
  ['ankle', 'heel'],
  ['heel', 'foot_index'],
  ['ankle', 'foot_index'],
];

/**
 * Displays real stage progress and draws detected landmarks onto the actual decoded frame
 * as MediaPipe Heavy completes inference. No fake progress bars.
 */
export function ProcessingStage({
  steps,
  statusMessage,
  progressCurrent,
  progressTotal,
  previewBitmap,
  previewPose,
  previewSide,
  error,
  onCancel,
}: ProcessingStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !previewBitmap) return;
    canvas.width = previewBitmap.width;
    canvas.height = previewBitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(previewBitmap, 0, 0);

    if (previewPose) {
      const w = canvas.width;
      const h = canvas.height;
      const lms = previewPose.landmarks;

      ctx.lineWidth = Math.max(2, w * 0.004);
      for (const [aName, bName] of BONES) {
        const a = lms[`${previewSide}_${aName}` as keyof typeof lms];
        const b = lms[`${previewSide}_${bName}` as keyof typeof lms];
        if (!a || !b) continue;
        const observed = a.observed && b.observed;
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash(observed ? [] : [6, 5]);
        ctx.strokeStyle = observed ? '#F4F1EA' : 'rgba(244, 241, 234, 0.7)';
        ctx.moveTo(a.x * w, a.y * h);
        ctx.lineTo(b.x * w, b.y * h);
        ctx.stroke();
        ctx.restore();
      }

      for (const key of ['shoulder', 'hip', 'knee', 'ankle', 'heel', 'foot_index']) {
        const pt = lms[`${previewSide}_${key}` as keyof typeof lms];
        if (!pt) continue;
        ctx.beginPath();
        ctx.arc(pt.x * w, pt.y * h, Math.max(4, w * 0.008), 0, Math.PI * 2);
        ctx.fillStyle = pt.observed ? '#F4F1EA' : '#101113';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = pt.observed ? '#16181D' : '#F4F1EA';
        ctx.stroke();
      }
    }
  }, [previewBitmap, previewPose, previewSide]);

  const pct = progressTotal > 0 ? Math.min(100, Math.round((progressCurrent / progressTotal) * 100)) : 0;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[var(--rule-strong)] pb-4">
        <div>
          <div className="font-mono-num text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
            Processing Locally in Browser
          </div>
          <h2 className="mt-1 text-xl font-semibold text-[var(--ink)]">{statusMessage}</h2>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--ink)]"
        >
          Cancel
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <div className="overflow-hidden rounded-sm border border-[var(--ink)] bg-[var(--stage)]">
            {previewBitmap ? (
              <canvas
                ref={canvasRef}
                className="mx-auto block max-h-[520px] w-auto max-w-full"
                aria-label="Live frame being analyzed with detected pose skeleton"
              />
            ) : (
              <div className="flex h-80 items-center justify-center font-mono-num text-xs text-[#F4F1EA]/60">
                Waiting for first decoded frame…
              </div>
            )}
          </div>
          {progressTotal > 0 ? (
            <div className="mt-3">
              <div className="mb-1 flex justify-between font-mono-num text-xs text-[var(--ink-muted)]">
                <span>
                  Frame {progressCurrent} / {progressTotal}
                </span>
                <span>{pct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--rule)]">
                <div
                  className="h-full origin-left bg-[var(--ink)] transition-transform duration-150"
                  style={{ transform: `scaleX(${pct / 100})` }}
                />
              </div>
            </div>
          ) : null}
        </div>

        <div className="lg:col-span-6">
          <ol className="divide-y divide-[var(--rule)] rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)]">
            {steps.map((step, i) => (
              <li key={step.id} className="flex items-start gap-3 px-4 py-3">
                <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
                  {step.status === 'done' ? (
                    <Check className="h-4 w-4 text-[var(--ink)]" aria-hidden="true" />
                  ) : step.status === 'active' ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--ink)]" aria-hidden="true" />
                  ) : (
                    <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-sm font-medium ${
                      step.status === 'pending'
                        ? 'text-[var(--ink-muted)]'
                        : step.status === 'error'
                        ? 'text-[#B3261E]'
                        : 'text-[var(--ink)]'
                    }`}
                  >
                    {step.label}
                  </div>
                  {step.detail ? (
                    <div className="mt-0.5 font-mono-num text-xs text-[var(--ink-muted)]">
                      {step.detail}
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>

          {error ? (
            <div
              role="alert"
              className="mt-4 rounded-sm border border-[#B3261E] bg-[var(--paper-elevated)] p-4 text-sm text-[#B3261E]"
            >
              {error}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
