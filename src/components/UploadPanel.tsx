'use client';

import { useRef, useState } from 'react';
import { Upload, AlertCircle, Lock, Info } from 'lucide-react';
import type { BarLoadContext } from '@/lib/types';

interface UploadPanelProps {
  onSelectFile: (file: File) => void;
  barLoadContext: BarLoadContext;
  onChangeBarLoad: (ctx: BarLoadContext) => void;
  error: string | null;
  disabled?: boolean;
}

export function UploadPanel({
  onSelectFile,
  barLoadContext,
  onChangeBarLoad,
  error,
  disabled = false,
}: UploadPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || disabled) return;
    onSelectFile(files[0]);
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="mb-8 grid gap-6 border-b border-[var(--rule-strong)] pb-8 lg:grid-cols-12 lg:items-end">
        <div className="lg:col-span-8">
          <div className="mb-2 font-mono-num text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
            Plumb · Local Browser Analysis
          </div>
          <h1 className="max-w-2xl text-3xl font-semibold tracking-tight text-[var(--ink)] sm:text-4xl">
            Squat analysis that shows its proof.
          </h1>
        </div>
        <div className="lg:col-span-4">
          <div className="flex items-start gap-2.5 rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-3 text-xs leading-relaxed text-[var(--ink-muted)]">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink)]" aria-hidden="true" />
            <span>
              <strong className="font-semibold text-[var(--ink)]">Video stays in your browser.</strong>{' '}
              Decoding, pose detection, bar tracking, and rule scoring run locally. When you request
              an explanation, structured measurements and verdicts are sent to this app&rsquo;s
              server, then to the configured model provider if enabled; video and frames are never
              sent.
            </span>
          </div>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-12">
        {/* Drop zone */}
        <div className="lg:col-span-7">
          <div
            role="button"
            tabIndex={0}
            aria-label="Upload side-view squat video"
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (!disabled) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
            className={`group flex min-h-[260px] cursor-pointer flex-col items-center justify-center rounded-sm border-2 border-dashed p-8 text-center transition-opacity ${
              dragging
                ? 'border-[var(--ink)] bg-[var(--paper-elevated)] opacity-100'
                : 'border-[var(--rule-strong)] bg-[var(--paper-elevated)]/70 hover:border-[var(--ink)]'
            } ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
          >
            <input
              ref={inputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v"
              className="sr-only"
              onChange={(e) => handleFiles(e.target.files)}
              disabled={disabled}
            />
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[var(--ink)] bg-[var(--paper)]">
              <Upload className="h-5 w-5 text-[var(--ink)]" aria-hidden="true" />
            </div>
            <p className="text-base font-medium text-[var(--ink)]">
              Drop a side-view barbell squat video, or click to choose
            </p>
            <p className="mt-2 font-mono-num text-xs text-[var(--ink-muted)]">
              MP4 (H.264) · WebM · MOV &nbsp;|&nbsp; Max 60 s &nbsp;|&nbsp; Max 100 MB
            </p>
            <span className="mt-5 inline-flex items-center rounded-sm border border-[var(--ink)] bg-[var(--ink)] px-4 py-2 text-xs font-medium tracking-wide text-[var(--paper)]">
              Select video file
            </span>
          </div>

          {error ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-sm border border-[#B3261E] bg-[var(--paper-elevated)] p-3.5 text-sm text-[#B3261E]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          {/* Bar load question grounded in ref p. 8 */}
          <fieldset className="mt-6 rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-4">
            <legend className="px-1 font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
              Bar load context (ref p. 8)
            </legend>
            <p className="mb-3 text-xs leading-relaxed text-[var(--ink-muted)]">
              Light or warm-up bars can sit slightly forward of midfoot for stability. Heavy working
              sets calibrate directly over the middle of the foot.
            </p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'heavy', label: 'Heavy / working set' },
                  { id: 'warmup', label: 'Warm-up / light bar' },
                  { id: 'unknown', label: 'Not sure' },
                ] as const
              ).map((opt) => {
                const active = barLoadContext === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeBarLoad(opt.id)}
                    aria-pressed={active}
                    className={`rounded-sm border px-3 py-1.5 text-xs font-medium transition-opacity ${
                      active
                        ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]'
                        : 'border-[var(--rule-strong)] bg-[var(--paper)] text-[var(--ink)] hover:border-[var(--ink)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </div>

        {/* Recording requirements & spec */}
        <aside className="space-y-5 lg:col-span-5">
          <div className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
            <h2 className="mb-3 font-mono-num text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ink)]">
              Recording requirements
            </h2>
            <ul className="space-y-2.5 text-sm leading-snug text-[var(--ink)]">
              <li className="flex gap-2.5">
                <span className="font-mono-num text-xs text-[var(--ink-muted)]">01</span>
                <span>
                  <strong>True side profile</strong> (camera perpendicular to the lifter, roughly hip
                  height). Front or angled views are downgraded or refused.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="font-mono-num text-xs text-[var(--ink-muted)]">02</span>
                <span>
                  <strong>Full body and feet in frame</strong> from head to shoe soles throughout
                  standing and bottom positions.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="font-mono-num text-xs text-[var(--ink-muted)]">03</span>
                <span>
                  <strong>Steady camera, one lifter</strong> in the foreground. Walkout, racking, and
                  incomplete reps are automatically excluded.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="font-mono-num text-xs text-[var(--ink-muted)]">04</span>
                <span>
                  <strong>Plate occlusion disclosure:</strong> large bumper plates can block the
                  shoulder or head. When blocked, those lines are drawn dashed or marked{' '}
                  <strong className="text-[#7A5F14]">Cannot assess</strong>.
                </span>
              </li>
            </ul>
          </div>

          <div className="rounded-sm border border-[var(--rule)] bg-[var(--paper)] p-4 text-xs leading-relaxed text-[var(--ink-muted)]">
            <div className="mb-1.5 flex items-center gap-1.5 font-mono-num text-[11px] uppercase tracking-wider text-[var(--ink)]">
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              Visual key
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono-num text-[11px]">
              <div className="flex items-center gap-2">
                <span className="inline-block h-0.5 w-6 bg-[var(--ink)]" />
                <span>Solid = measured</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-block h-0.5 w-6 border-t-2 border-dashed border-[var(--ink)]" />
                <span>Dashed = estimated</span>
              </div>
              <div className="col-span-2 flex items-center gap-2">
                <span className="inline-block h-4 w-0 border-l-2 border-dashed border-[var(--ink)]" />
                <span>Vertical dashed plumb line = midfoot balance reference</span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
