'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { mapRepPhaseTimestamp } from '@/lib/repTimeline';
import type { BarSample, FramePose, RepMeasurements, RepSegment, RuleFinding, Side } from '@/lib/types';

interface VideoEvidenceCanvasProps {
  videoUrl: string;
  frames: FramePose[];
  side: Side;
  barSamples?: BarSample[];
  midfootX?: number;
  reps?: RepSegment[];
  activeFinding?: RuleFinding | null;
  activeMeasurement?: RepMeasurements | null;
  compareFrames?: FramePose[] | null;
  comparePrimaryRep?: RepSegment | null;
  compareRep?: RepSegment | null;
  compareOffset?: { dx: number; dy: number } | null;
  seekRequest?: { timestampMs: number; nonce: number } | null;
  onTimeUpdate?: (timestampMs: number, frameIndex: number) => void;
  showBarPath?: boolean;
  showPlumbLine?: boolean;
  showSkeleton?: boolean;
}

const SEGMENTS: Array<[string, string]> = [
  ['shoulder', 'hip'],
  ['hip', 'knee'],
  ['knee', 'ankle'],
  ['ankle', 'heel'],
  ['heel', 'foot_index'],
  ['ankle', 'foot_index'],
];

function findNearestFrameIndex(frames: FramePose[], timestampMs: number): number {
  if (frames.length === 0) return -1;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].timestampMs < timestampMs) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0) {
    const prevDiff = Math.abs(frames[lo - 1].timestampMs - timestampMs);
    const currDiff = Math.abs(frames[lo].timestampMs - timestampMs);
    if (prevDiff < currDiff) return lo - 1;
  }
  return lo;
}

/**
 * rVFC-synced video + biomechanical drafting overlay on a dark stage (#101113).
 *
 * INVARIANT (AGENTS.md):
 * - NEVER render verdict text ("Meets standard" / "Does not meet standard" / "Cannot assess")
 *   on the dark video stage. Verdict labels live exclusively on paper backgrounds.
 * - Solid = measured/observed, Dashed = estimated/occluded.
 * - Break bar path polyline whenever tracking is lost (never invent/interpolate gaps).
 */
export function VideoEvidenceCanvas({
  videoUrl,
  frames,
  side,
  barSamples = [],
  midfootX,
  activeMeasurement = null,
  activeFinding = null,
  compareFrames = null,
  comparePrimaryRep = null,
  compareRep = null,
  compareOffset = null,
  seekRequest = null,
  onTimeUpdate,
  showBarPath = true,
  showPlumbLine = true,
  showSkeleton = true,
}: VideoEvidenceCanvasProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);

  const drawOverlay = useCallback(
    (mediaTimeMs: number) => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas) return;
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (!w || !h) return;

      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);

      const idx = findNearestFrameIndex(frames, mediaTimeMs);
      const frame = idx >= 0 ? frames[idx] : null;
      const strokeBase = Math.max(2, Math.min(w, h) * 0.004);

      // 1. Midfoot dashed plumb line (signature motif, ref p. 8–9)
      if (showPlumbLine && typeof midfootX === 'number' && Number.isFinite(midfootX)) {
        const px = midfootX * w;
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([strokeBase * 3.5, strokeBase * 2.5]);
        ctx.strokeStyle = 'rgba(244, 241, 234, 0.78)';
        ctx.lineWidth = Math.max(1.5, strokeBase * 0.7);
        ctx.moveTo(px, h * 0.08);
        ctx.lineTo(px, h * 0.96);
        ctx.stroke();

        // Midfoot triangle marker on the ground (inspired by Fig 2-5)
        const baseY = frame?.landmarks[`${side}_heel`]?.y
          ? Math.max(
              frame.landmarks[`${side}_heel`]!.y,
              frame.landmarks[`${side}_foot_index`]?.y ?? 0
            ) * h
          : h * 0.9;
        ctx.setLineDash([]);
        ctx.fillStyle = '#F4F1EA';
        ctx.beginPath();
        ctx.moveTo(px, baseY);
        ctx.lineTo(px - strokeBase * 2.5, baseY + strokeBase * 4);
        ctx.lineTo(px + strokeBase * 2.5, baseY + strokeBase * 4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 2. Ghost comparison overlay (aligned at bottom if active)
      if (
        compareFrames &&
        compareFrames.length > 0 &&
        comparePrimaryRep &&
        compareRep &&
        compareOffset &&
        frame &&
        mediaTimeMs >= comparePrimaryRep.startMs &&
        mediaTimeMs <= comparePrimaryRep.endMs
      ) {
        const comparisonTimeMs = mapRepPhaseTimestamp(
          mediaTimeMs,
          comparePrimaryRep,
          compareRep
        );
        const gIdx =
          comparisonTimeMs === null
            ? -1
            : findNearestFrameIndex(compareFrames, comparisonTimeMs);
        const g = gIdx >= 0 ? compareFrames[gIdx] : null;
        ctx.save();
        ctx.setLineDash([strokeBase * 2, strokeBase * 2]);
        ctx.strokeStyle = 'rgba(216, 210, 196, 0.72)';
        ctx.lineWidth = strokeBase * 0.8;
        if (g) {
          for (const [aName, bName] of SEGMENTS) {
            const a = g.landmarks[`${side}_${aName}` as keyof typeof g.landmarks];
            const b = g.landmarks[`${side}_${bName}` as keyof typeof g.landmarks];
            if (!a || !b) continue;
            ctx.beginPath();
            ctx.moveTo((a.x + compareOffset.dx) * w, (a.y + compareOffset.dy) * h);
            ctx.lineTo((b.x + compareOffset.dx) * w, (b.y + compareOffset.dy) * h);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 3. Bar path drawn up to current timestamp; breaks cleanly on lost frames
      if (showBarPath && barSamples.length > 0) {
        ctx.save();
        ctx.lineWidth = Math.max(2, strokeBase * 1.1);
        ctx.strokeStyle = '#F4F1EA';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        let inSegment = false;
        ctx.beginPath();
        for (const s of barSamples) {
          if (s.timestampMs > mediaTimeMs + 40) break;
          if (s.lost) {
            if (inSegment) {
              ctx.stroke();
              ctx.beginPath();
              inSegment = false;
            }
            continue;
          }
          const sx = s.x * w;
          const sy = s.y * h;
          if (!inSegment) {
            ctx.moveTo(sx, sy);
            inSegment = true;
          } else {
            ctx.lineTo(sx, sy);
          }
        }
        if (inSegment) ctx.stroke();

        // Draw current bar-end ring
        const curBar = barSamples[idx] ?? barSamples.find((b) => Math.abs(b.timestampMs - mediaTimeMs) < 60);
        if (curBar && !curBar.lost) {
          const bx = curBar.x * w;
          const by = curBar.y * h;
          const r = Math.max(7, strokeBase * 3.2);
          ctx.beginPath();
          ctx.arc(bx, by, r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(16, 17, 19, 0.35)';
          ctx.fill();
          ctx.lineWidth = Math.max(2, strokeBase * 0.9);
          ctx.strokeStyle = '#F4F1EA';
          ctx.setLineDash(curBar.confidence >= 0.6 ? [] : [4, 3]);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Skeleton (solid = observed, dashed = estimated/occluded)
      if (showSkeleton && frame) {
        const lms = frame.landmarks;
        for (const [aName, bName] of SEGMENTS) {
          const a = lms[`${side}_${aName}` as keyof typeof lms];
          const b = lms[`${side}_${bName}` as keyof typeof lms];
          if (!a || !b) continue;
          const observed = a.observed && b.observed;
          ctx.save();
          ctx.beginPath();
          ctx.setLineDash(observed ? [] : [strokeBase * 2.5, strokeBase * 2]);
          ctx.strokeStyle = observed ? '#F4F1EA' : 'rgba(244, 241, 234, 0.65)';
          ctx.lineWidth = strokeBase;
          ctx.moveTo(a.x * w, a.y * h);
          ctx.lineTo(b.x * w, b.y * h);
          ctx.stroke();
          ctx.restore();
        }

        // Evidence highlight geometry for selected rule (NO verdict words on stage!)
        if (activeFinding?.ruleId === 'depth') {
          const hip = lms[`${side}_hip`];
          const knee = lms[`${side}_knee`];
          if (hip && knee) {
            ctx.save();
            ctx.setLineDash([strokeBase * 2, strokeBase * 2]);
            ctx.strokeStyle = 'rgba(244, 241, 234, 0.9)';
            ctx.lineWidth = Math.max(1.5, strokeBase * 0.7);
            // Horizontal reference line at knee height
            const span = Math.max(w * 0.28, Math.abs(hip.x - knee.x) * w * 1.8);
            const minX = Math.min(hip.x, knee.x) * w - span * 0.25;
            const maxX = Math.max(hip.x, knee.x) * w + span * 0.25;
            ctx.beginPath();
            ctx.moveTo(minX, knee.y * h);
            ctx.lineTo(maxX, knee.y * h);
            ctx.stroke();
            // Hip-to-knee crease line
            ctx.setLineDash(hip.observed && knee.observed ? [] : [strokeBase * 2, strokeBase * 1.5]);
            ctx.lineWidth = strokeBase * 1.3;
            ctx.beginPath();
            ctx.moveTo(hip.x * w, hip.y * h);
            ctx.lineTo(knee.x * w, knee.y * h);
            ctx.stroke();
            ctx.restore();
          }
        }

        if (activeFinding?.ruleId === 'back_angle_bottom' || activeFinding?.ruleId === 'hips_lead_ascent') {
          const hip = lms[`${side}_hip`];
          const shoulder = lms[`${side}_shoulder`];
          if (hip && shoulder) {
            const hx = hip.x * w;
            const hy = hip.y * h;
            const sx = shoulder.x * w;
            const sy = shoulder.y * h;
            const angle = Math.atan2(hy - sy, Math.abs(sx - hx));
            const facingLeft = sx < hx;
            ctx.save();
            // Horizontal baseline from hip
            ctx.setLineDash([strokeBase * 2, strokeBase * 1.5]);
            ctx.strokeStyle = 'rgba(244, 241, 234, 0.8)';
            ctx.lineWidth = Math.max(1.5, strokeBase * 0.65);
            ctx.beginPath();
            ctx.moveTo(hx, hy);
            ctx.lineTo(facingLeft ? hx - w * 0.16 : hx + w * 0.16, hy);
            ctx.stroke();

            // Swept angle arc
            ctx.setLineDash([]);
            ctx.beginPath();
            const r = Math.min(w, h) * 0.085;
            if (facingLeft) {
              ctx.arc(hx, hy, r, Math.PI, Math.PI + angle, false);
            } else {
              ctx.arc(hx, hy, r, -angle, 0, false);
            }
            ctx.strokeStyle = '#F4F1EA';
            ctx.lineWidth = Math.max(1.5, strokeBase * 0.8);
            ctx.stroke();
            ctx.restore();
          }
        }

        if (activeFinding?.ruleId === 'knees_past_toes') {
          const toe = lms[`${side}_foot_index`];
          if (toe) {
            ctx.save();
            ctx.setLineDash([strokeBase * 2, strokeBase * 2]);
            ctx.strokeStyle = 'rgba(244, 241, 234, 0.85)';
            ctx.lineWidth = Math.max(1.5, strokeBase * 0.7);
            ctx.beginPath();
            ctx.moveTo(toe.x * w, toe.y * h);
            ctx.lineTo(toe.x * w, toe.y * h - h * 0.25);
            ctx.stroke();
            ctx.restore();
          }
        }

        if (
          activeFinding?.ruleId === 'bar_over_midfoot' ||
          activeFinding?.ruleId === 'bar_path_vertical'
        ) {
          const evidenceBar = barSamples.find(
            (sample) => sample.frameIndex === activeFinding.evidenceFrame
          );
          if (evidenceBar && !evidenceBar.lost) {
            const bx = evidenceBar.x * w;
            const by = evidenceBar.y * h;
            ctx.save();
            ctx.setLineDash([strokeBase * 2, strokeBase * 1.5]);
            ctx.strokeStyle = 'rgba(244, 241, 234, 0.95)';
            ctx.lineWidth = Math.max(1.5, strokeBase * 0.8);
            if (activeFinding.ruleId === 'bar_over_midfoot' && activeMeasurement) {
              const midfootPx = activeMeasurement.midfootX * w;
              ctx.beginPath();
              ctx.moveTo(bx, by);
              ctx.lineTo(midfootPx, by);
              ctx.stroke();
              ctx.beginPath();
              ctx.moveTo(midfootPx, by - strokeBase * 2);
              ctx.lineTo(midfootPx, by + strokeBase * 2);
              ctx.stroke();
            }
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(bx, by, Math.max(8, strokeBase * 4), 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }

        if (activeFinding?.ruleId === 'feet_flat' && activeMeasurement) {
          const heel = lms[`${side}_heel`];
          if (heel) {
            const heelX = heel.x * w;
            const heelY = heel.y * h;
            const baselineY = activeMeasurement.footY * h;
            ctx.save();
            ctx.setLineDash([strokeBase * 2, strokeBase * 1.5]);
            ctx.strokeStyle = 'rgba(244, 241, 234, 0.95)';
            ctx.lineWidth = Math.max(1.5, strokeBase * 0.8);
            ctx.beginPath();
            ctx.moveTo(heelX, heelY);
            ctx.lineTo(heelX, baselineY);
            ctx.moveTo(heelX - strokeBase * 2, baselineY);
            ctx.lineTo(heelX + strokeBase * 2, baselineY);
            ctx.stroke();
            ctx.restore();
          }
        }

        // Joint dots (filled = observed, hollow ring = estimated/occluded)
        for (const name of ['shoulder', 'hip', 'knee', 'ankle', 'heel', 'foot_index']) {
          const pt = lms[`${side}_${name}` as keyof typeof lms];
          if (!pt) continue;
          const r = Math.max(4, strokeBase * 2);
          ctx.beginPath();
          ctx.arc(pt.x * w, pt.y * h, r, 0, Math.PI * 2);
          ctx.fillStyle = pt.observed ? '#F4F1EA' : '#101113';
          ctx.fill();
          ctx.lineWidth = Math.max(1.5, strokeBase * 0.75);
          ctx.strokeStyle = pt.observed ? '#16181D' : '#F4F1EA';
          ctx.stroke();
        }
      }

      onTimeUpdate?.(mediaTimeMs, idx);
    },
    [
      frames,
      side,
      barSamples,
      midfootX,
      activeMeasurement,
      activeFinding,
      compareFrames,
      comparePrimaryRep,
      compareRep,
      compareOffset,
      onTimeUpdate,
      showBarPath,
      showPlumbLine,
      showSkeleton,
    ]
  );

  // Sync canvas using requestVideoFrameCallback with rAF fallback
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let rafId = 0;
    let rvfcId = 0;
    let cancelled = false;
    const vWithRvfc = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    };

    const tickRvfc = (_now: number, meta: { mediaTime: number }) => {
      if (cancelled) return;
      const ms = Math.round(meta.mediaTime * 1000);
      setCurrentMs(ms);
      drawOverlay(ms);
      if (vWithRvfc.requestVideoFrameCallback) {
        rvfcId = vWithRvfc.requestVideoFrameCallback(tickRvfc);
      }
    };

    const tickRaf = () => {
      if (cancelled) return;
      const ms = Math.round(video.currentTime * 1000);
      setCurrentMs(ms);
      drawOverlay(ms);
      if (!video.paused && !video.ended) {
        rafId = requestAnimationFrame(tickRaf);
      }
    };

    const onPlay = () => {
      setPlaying(true);
      if (typeof vWithRvfc.requestVideoFrameCallback === 'function') {
        rvfcId = vWithRvfc.requestVideoFrameCallback(tickRvfc);
      } else {
        rafId = requestAnimationFrame(tickRaf);
      }
    };

    const onPauseOrSeek = () => {
      setPlaying(!video.paused && !video.ended);
      const ms = Math.round(video.currentTime * 1000);
      setCurrentMs(ms);
      drawOverlay(ms);
    };

    const onLoaded = () => {
      setDurationMs(Math.round(video.duration * 1000));
      drawOverlay(Math.round(video.currentTime * 1000));
    };

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPauseOrSeek);
    video.addEventListener('ended', onPauseOrSeek);
    video.addEventListener('seeked', onPauseOrSeek);
    video.addEventListener('loadedmetadata', onLoaded);

    if (video.readyState >= 1) {
      onLoaded();
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (rvfcId && vWithRvfc.cancelVideoFrameCallback) {
        vWithRvfc.cancelVideoFrameCallback(rvfcId);
      }
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPauseOrSeek);
      video.removeEventListener('ended', onPauseOrSeek);
      video.removeEventListener('seeked', onPauseOrSeek);
      video.removeEventListener('loadedmetadata', onLoaded);
    };
  }, [drawOverlay]);

  // Redraw when overlay state/finding changes while paused
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    drawOverlay(Math.round(video.currentTime * 1000));
  }, [drawOverlay]);

  // Handle jump-to-evidence requests
  useEffect(() => {
    if (!seekRequest || !videoRef.current) return;
    videoRef.current.pause();
    videoRef.current.currentTime = Math.max(0, seekRequest.timestampMs / 1000);
  }, [seekRequest]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      if (v.ended) v.currentTime = 0;
      void v.play();
    } else {
      v.pause();
    }
  };

  const setRate = (r: number) => {
    setPlaybackRate(r);
    if (videoRef.current) videoRef.current.playbackRate = r;
  };

  return (
    <div className="overflow-hidden rounded-sm border border-[var(--ink)] bg-[var(--stage)]">
      {/* Dark video stage — NO verdict text here */}
      <div className="relative mx-auto flex max-h-[600px] items-center justify-center bg-[var(--stage)]">
        <div className="relative inline-block max-h-[600px] max-w-full">
          <video
            ref={videoRef}
            src={videoUrl}
            playsInline
            muted
            className="block max-h-[600px] w-auto max-w-full"
            onClick={togglePlay}
          />
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          />
        </div>
      </div>

      {/* Controls bar (rendered on paper background strip below dark stage) */}
      <div className="flex flex-wrap items-center gap-3 border-t border-[var(--ink)] bg-[var(--paper-elevated)] px-3 py-2">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pause video' : 'Play video'}
          className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--ink)] hover:text-[var(--paper)]"
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => {
            if (videoRef.current) {
              videoRef.current.pause();
              videoRef.current.currentTime = 0;
            }
          }}
          aria-label="Restart video"
          className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-[var(--rule-strong)] bg-[var(--paper)] text-[var(--ink)] hover:border-[var(--ink)]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>

        <input
          type="range"
          min={0}
          max={Math.max(1, durationMs)}
          step={10}
          value={currentMs}
          aria-label="Video playback position"
          onChange={(e) => {
            if (!videoRef.current) return;
            videoRef.current.pause();
            videoRef.current.currentTime = Number(e.target.value) / 1000;
          }}
          className="h-1.5 min-w-[120px] flex-1 cursor-pointer accent-[#16181D]"
        />

        <span className="font-mono-num text-xs text-[var(--ink)]">
          {(currentMs / 1000).toFixed(2)}s / {(durationMs / 1000).toFixed(2)}s
        </span>

        <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
          {[0.25, 0.5, 1].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRate(r)}
              aria-pressed={playbackRate === r}
              className={`rounded-sm border px-2 py-1 font-mono-num text-[11px] ${
                playbackRate === r
                  ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]'
                  : 'border-[var(--rule-strong)] bg-[var(--paper)] text-[var(--ink-muted)] hover:text-[var(--ink)]'
              }`}
            >
              {r}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
