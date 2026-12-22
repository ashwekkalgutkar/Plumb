'use client';

import { useEffect, useRef, useState } from 'react';
import type { Point2D } from '@/lib/types';

interface BarConfirmationStageProps {
  bitmap: ImageBitmap;
  suggestedPoint: Point2D;
  candidateScore: number;
  timestampMs: number;
  onConfirm: (point: Point2D) => void;
  onNoBar: () => void;
  onCancel: () => void;
}

export function BarConfirmationStage({
  bitmap,
  suggestedPoint,
  candidateScore,
  timestampMs,
  onConfirm,
  onNoBar,
  onCancel,
}: BarConfirmationStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [point, setPoint] = useState(suggestedPoint);

  useEffect(() => {
    setPoint(suggestedPoint);
  }, [suggestedPoint]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    ctx.drawImage(bitmap, 0, 0);

    const x = point.x * canvas.width;
    const y = point.y * canvas.height;
    const radius = Math.max(10, Math.min(canvas.width, canvas.height) * 0.025);
    ctx.save();
    ctx.strokeStyle = '#F4F1EA';
    ctx.lineWidth = Math.max(2, canvas.width * 0.004);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.moveTo(x - radius * 1.5, y);
    ctx.lineTo(x + radius * 1.5, y);
    ctx.moveTo(x, y - radius * 1.5);
    ctx.lineTo(x, y + radius * 1.5);
    ctx.stroke();
    ctx.restore();
  }, [bitmap, point]);

  const choosePoint = (x: number, y: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    setPoint({
      x: Math.min(1, Math.max(0, (x - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (y - rect.top) / rect.height)),
    });
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--rule-strong)] pb-4">
        <div>
          <div className="font-mono-num text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
            Bar confirmation · local video
          </div>
          <h1 className="mt-1 text-2xl font-semibold text-[var(--ink)]">
            Confirm the near plate center
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--ink-muted)]">
            The marked location is an automatic suggestion, not a verified measurement. Click the
            visible bar end to correct it; use the arrow keys for fine adjustment.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] px-3 py-2 text-xs font-medium text-[var(--ink)] hover:border-[var(--ink)]"
        >
          Cancel analysis
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <div className="overflow-hidden border border-[var(--ink)] bg-[var(--stage)]">
            <canvas
              ref={canvasRef}
              role="button"
              tabIndex={0}
              aria-label="Bar-end preview. Click to place the center; use arrow keys to adjust and Enter to confirm."
              onClick={(event) => choosePoint(event.clientX, event.clientY)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  onConfirm(point);
                  return;
                }
                const step = event.shiftKey ? 0.02 : 0.005;
                const delta =
                  event.key === 'ArrowLeft'
                    ? { x: -step, y: 0 }
                    : event.key === 'ArrowRight'
                      ? { x: step, y: 0 }
                      : event.key === 'ArrowUp'
                        ? { x: 0, y: -step }
                        : event.key === 'ArrowDown'
                          ? { x: 0, y: step }
                          : null;
                if (!delta) return;
                event.preventDefault();
                setPoint((current) => ({
                  x: Math.min(1, Math.max(0, current.x + delta.x)),
                  y: Math.min(1, Math.max(0, current.y + delta.y)),
                }));
              }}
              className="mx-auto block max-h-[70vh] w-auto max-w-full cursor-crosshair focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            />
          </div>
          <div className="mt-2 font-mono-num text-xs text-[var(--ink-muted)]">
            Preview at {(timestampMs / 1000).toFixed(2)} s · candidate score {candidateScore.toFixed(2)} (not a calibrated probability)
          </div>
        </div>

        <aside className="space-y-4 lg:col-span-4">
          <div className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
            <h2 className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
              Selected location
            </h2>
            <p className="mt-2 font-mono-num text-sm text-[var(--ink)]">
              x {point.x.toFixed(3)} · y {point.y.toFixed(3)}
            </p>
            <button
              type="button"
              onClick={() => onConfirm(point)}
              className="mt-5 w-full rounded-sm border border-[var(--ink)] bg-[var(--ink)] px-4 py-2.5 text-sm font-medium text-[var(--paper)] hover:opacity-90"
            >
              Confirm bar center and continue
            </button>
            <button
              type="button"
              onClick={onNoBar}
              className="mt-2 w-full rounded-sm border border-[var(--rule-strong)] bg-[var(--paper)] px-4 py-2.5 text-sm font-medium text-[var(--ink)] hover:border-[var(--ink)]"
            >
              No visible bar end
            </button>
          </div>
        </aside>
      </div>
    </main>
  );
}
