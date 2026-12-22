'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SiteHeader } from '@/components/SiteHeader';
import { UploadPanel } from '@/components/UploadPanel';
import { ProcessingStage, type ProcessingStepState } from '@/components/ProcessingStage';
import { BarConfirmationStage } from '@/components/BarConfirmationStage';
import { VideoEvidenceCanvas } from '@/components/VideoEvidenceCanvas';
import { RulebookEditor } from '@/components/RulebookEditor';
import { RepTimeline } from '@/components/RepTimeline';
import { VerdictBadge } from '@/components/VerdictBadge';
import { probeVideoFile } from '@/lib/probe';
import { decodeVideoFrames } from '@/lib/frameDecoder';
import { createPoseProvider, selectCameraFacingSide } from '@/lib/poseProvider';
import { autoDetectBarCenter, bitmapToGrayFrame, trackBarFromSeed, type GrayFrame } from '@/lib/barTracker';
import { detectReps } from '@/lib/repDetection';
import { measureRep } from '@/lib/measurements';
import { evaluateMeasurements } from '@/lib/ruleEngine';
import { explainResponseSchema } from '@/lib/explanation';
import { assessSuitability } from '@/lib/suitability';
import { useRulebook } from '@/lib/useRulebook';
import type {
  BarLoadContext,
  BarSample,
  ExplainPayload,
  FramePose,
  ExplainResponse,
  IgnoredSegment,
  Point2D,
  RepMeasurements,
  RepSegment,
  RuleFinding,
  Side,
  SuitabilityReport,
  VideoMetadata,
} from '@/lib/types';

type Stage = 'upload' | 'processing' | 'bar-confirm' | 'results';

interface BarSelectionState {
  bitmap: ImageBitmap;
  grayFrames: GrayFrame[];
  seedFrameIndex: number;
  point: Point2D;
  candidateScore: number;
  timestampMs: number;
}

export default function HomePage() {
  const [stage, setStage] = useState<Stage>('upload');
  const [barLoadContext, setBarLoadContext] = useState<BarLoadContext>('heavy');
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);
  const [frames, setFrames] = useState<FramePose[]>([]);
  const [barSamples, setBarSamples] = useState<BarSample[]>([]);
  const [reps, setReps] = useState<RepSegment[]>([]);
  const [ignoredSegments, setIgnoredSegments] = useState<IgnoredSegment[]>([]);
  const [measurements, setMeasurements] = useState<RepMeasurements[]>([]);
  const [suitability, setSuitability] = useState<SuitabilityReport | null>(null);
  const [barSelection, setBarSelection] = useState<BarSelectionState | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [explanation, setExplanation] = useState<ExplainResponse | null>(null);
  const [explanationLoading, setExplanationLoading] = useState(false);
  const [explanationError, setExplanationError] = useState<string | null>(null);
  const [side, setSide] = useState<Side>('left');
  const [poseBackend, setPoseBackend] = useState<string>('');
  const [activeFinding, setActiveFinding] = useState<RuleFinding | null>(null);
  const [seekRequest, setSeekRequest] = useState<{ timestampMs: number; nonce: number } | null>(null);
  const [timelineMs, setTimelineMs] = useState(0);
  const [timelineRepNumber, setTimelineRepNumber] = useState<number | null>(null);
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareRepNumber, setCompareRepNumber] = useState<number | null>(null);
  const seekNonceRef = useRef(0);
  const lastTimelineUpdateRef = useRef(0);
  const { rules, loading: rulesLoading, error: rulesError } = useRulebook();
  const explanationAbortRef = useRef<AbortController | null>(null);
  const findings = useMemo(
    () => evaluateMeasurements(rules, measurements, reps, barLoadContext),
    [rules, measurements, reps, barLoadContext]
  );
  const activeMeasurement = activeFinding
    ? measurements.find((measurement) => measurement.repNumber === activeFinding.repNumber) ?? null
    : null;
  const explainedFinding = explanation?.topFix
    ? findings.find(
        (finding) =>
          finding.repNumber === explanation.topFix?.repNumber &&
          finding.ruleId === explanation.topFix.ruleId
      )
    : undefined;
  const timelineRep = reps.find((rep) => rep.repNumber === timelineRepNumber) ?? reps[0];
  const compareRep = reps.find((rep) => rep.repNumber === compareRepNumber);
  const compareFrames = useMemo(
    () =>
      compareEnabled && compareRep
        ? frames.filter(
            (frame) =>
              frame.timestampMs >= compareRep.startMs && frame.timestampMs <= compareRep.endMs
          )
        : null,
    [compareEnabled, compareRep, frames]
  );
  const compareOffset = useMemo(() => {
    if (!compareEnabled || !timelineRep || !compareRep) return null;
    const primaryBottom = frames.find((frame) => frame.frameIndex === timelineRep.bottomFrame);
    const ghostBottom = frames.find((frame) => frame.frameIndex === compareRep.bottomFrame);
    const primaryHip = primaryBottom?.landmarks[`${side}_hip`];
    const ghostHip = ghostBottom?.landmarks[`${side}_hip`];
    if (!primaryHip || !ghostHip) return null;
    return {
      dx: primaryHip.x - ghostHip.x,
      dy: primaryHip.y - ghostHip.y,
    };
  }, [compareEnabled, compareRep, frames, side, timelineRep]);
  const compareUnavailableReason =
    compareEnabled && reps.length > 1 && !compareOffset
      ? 'bottom hip landmarks are not available for both selected reps.'
      : null;

  useEffect(() => {
    setTimelineRepNumber((current) =>
      reps.some((rep) => rep.repNumber === current) ? current : reps[0]?.repNumber ?? null
    );
    setCompareRepNumber((current) => {
      const primary =
        reps.find((rep) => rep.repNumber === timelineRepNumber)?.repNumber ?? reps[0]?.repNumber;
      return current !== null && reps.some((rep) => rep.repNumber === current && rep.repNumber !== primary)
        ? current
        : reps.find((rep) => rep.repNumber !== primary)?.repNumber ?? null;
    });
    if (reps.length < 2) setCompareEnabled(false);
  }, [reps, timelineRepNumber]);

  useEffect(() => {
    explanationAbortRef.current?.abort();
    explanationAbortRef.current = null;
    setExplanation(null);
    setExplanationError(null);
    setExplanationLoading(false);
  }, [findings, suitability]);

  const [statusMessage, setStatusMessage] = useState('Preparing…');
  const [progressCurrent, setProgressCurrent] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [previewBitmap, setPreviewBitmap] = useState<ImageBitmap | null>(null);
  const [previewPose, setPreviewPose] = useState<FramePose | null>(null);
  const [procError, setProcError] = useState<string | null>(null);
  const [steps, setSteps] = useState<ProcessingStepState[]>([]);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      explanationAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      barSelection?.bitmap.close();
    };
  }, [barSelection]);

  const updateStep = useCallback((id: string, patch: Partial<ProcessingStepState>) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }, []);

  const handleReset = () => {
    abortRef.current?.abort();
    explanationAbortRef.current?.abort();
    explanationAbortRef.current = null;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(null);
    setMetadata(null);
    setFrames([]);
    setBarSamples([]);
    setReps([]);
    setIgnoredSegments([]);
    setMeasurements([]);
    setSuitability(null);
    setBarSelection(null);
    setAnalysisError(null);
    setExplanation(null);
    setExplanationError(null);
    setExplanationLoading(false);
    setActiveFinding(null);
    setSeekRequest(null);
    setTimelineMs(0);
    setTimelineRepNumber(null);
    setCompareEnabled(false);
    setCompareRepNumber(null);
    setPreviewBitmap(null);
    setPreviewPose(null);
    setUploadError(null);
    setProcError(null);
    setStage('upload');
  };

  const handleSelectFile = async (file: File) => {
    setUploadError(null);
    setProcError(null);
    setAnalysisError(null);

    const probed = await probeVideoFile(file);
    if (!probed.ok) {
      setUploadError(probed.error);
      return;
    }

    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setMetadata(probed.metadata);
    setStage('processing');

    setSteps([
      { id: 'probe', label: 'Probe video metadata & limits', status: 'done', detail: `${probed.metadata.width}×${probed.metadata.height}, ${probed.metadata.durationSec.toFixed(1)} s` },
      { id: 'decode', label: 'Decode frames offline (real timestamps)', status: 'active' },
      { id: 'pose', label: 'MediaPipe Pose Landmarker Heavy', status: 'pending' },
      { id: 'side', label: 'Lock single camera-facing side', status: 'pending' },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;
    let decodedBitmaps: ImageBitmap[] = [];

    try {
      setStatusMessage('Decoding frames offline in browser…');
      const decoded = await decodeVideoFrames(url, probed.metadata.durationSec, {
        maxFps: 24,
        maxDimension: 960,
        signal: controller.signal,
        onProgress: (cur, tot, tsMs) => {
          setProgressCurrent(cur);
          setProgressTotal(tot);
          setStatusMessage(`Decoding frame at ${(tsMs / 1000).toFixed(2)} s…`);
        },
      });
      decodedBitmaps = decoded.frames.map((frame) => frame.bitmap);

      if (decoded.frames.length === 0) {
        throw new Error('No frames could be decoded from this video.');
      }

      setMetadata({ ...probed.metadata, estimatedFps: decoded.measuredFps });
      setPreviewBitmap(decoded.frames[0].bitmap);
      updateStep('decode', {
        status: 'done',
        detail: `${decoded.frames.length} frames · ${decoded.measuredFps} fps measured`,
      });
      updateStep('pose', { status: 'active', detail: 'Initializing Pose Landmarker Heavy…' });

      setProgressCurrent(0);
      setProgressTotal(decoded.frames.length);

      const provider = await createPoseProvider((msg) => {
        setStatusMessage(msg);
        updateStep('pose', { detail: msg });
      });

      try {
        setPoseBackend(provider.backend);
        const poses = await provider.processFrames(
          decoded.frames,
          {
            onFrame: (pose, done, total) => {
              setProgressCurrent(done);
              setProgressTotal(total);
              setStatusMessage(`Running Pose Landmarker Heavy (${done}/${total})…`);
              if (done % 4 === 0 || done === 1 || done === total) {
                setPreviewBitmap(decoded.frames[done - 1].bitmap);
                setPreviewPose(pose);
              }
            },
          },
          controller.signal
        );

        updateStep('pose', {
          status: 'done',
          detail: `${poses.length} frames · backend: ${provider.backend}`,
        });
        updateStep('side', { status: 'active' });

        const chosenSide = selectCameraFacingSide(poses);
        setSide(chosenSide);
        setPreviewSideSafe(chosenSide);
        updateStep('side', {
          status: 'done',
          detail: `Locked camera-facing side: ${chosenSide}`,
        });

        setFrames(poses);
        const poseSuitability = assessSuitability(poses, chosenSide);
        setSuitability(poseSuitability);

        if (poseSuitability.status === 'refused') {
          setBarSamples([]);
          setReps([]);
          setIgnoredSegments([]);
          setMeasurements([]);
          setPreviewBitmap(null);
          setPreviewPose(null);
          for (const bitmap of decodedBitmaps) bitmap.close();
          decodedBitmaps = [];
          setStage('results');
          return;
        }

        setStatusMessage('Preparing local frames for bar tracking…');
        const grayFrames = decoded.frames.map((frame) =>
          bitmapToGrayFrame(frame.bitmap, frame.frameIndex, frame.timestampMs)
        );
        let seedFrameIndex = 0;
        let bestVisibility = -1;
        for (let i = 0; i < poses.length; i++) {
          const shoulder = poses[i].landmarks[`${chosenSide}_shoulder`];
          const hip = poses[i].landmarks[`${chosenSide}_hip`];
          const visibility = (shoulder?.visibility ?? 0) + (hip?.visibility ?? 0);
          if (visibility > bestVisibility) {
            bestVisibility = visibility;
            seedFrameIndex = i;
          }
        }
        const suggestion = autoDetectBarCenter(
          grayFrames[seedFrameIndex],
          poses[seedFrameIndex],
          chosenSide
        );
        const preview = decoded.frames[seedFrameIndex];
        for (let i = 0; i < decodedBitmaps.length; i++) {
          if (i !== seedFrameIndex) decodedBitmaps[i].close();
        }
        decodedBitmaps = [preview.bitmap];
        setPreviewBitmap(null);
        setPreviewPose(null);
        setBarSelection({
          bitmap: preview.bitmap,
          grayFrames,
          seedFrameIndex,
          point: suggestion.point,
          candidateScore: suggestion.confidence,
          timestampMs: preview.timestampMs,
        });
        setSteps((prev) => [
          ...prev,
          { id: 'bar', label: 'Confirm near bar end, then track the real path', status: 'active' },
        ]);
        setStage('bar-confirm');
      } finally {
        provider.dispose();
      }
    } catch (err) {
      for (const bitmap of decodedBitmaps) bitmap.close();
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'Unexpected processing error.';
      setProcError(msg);
      setStatusMessage('Processing failed');
      setSteps((prev) =>
        prev.map((s) => (s.status === 'active' ? { ...s, status: 'error', detail: msg } : s))
      );
    }
  };

  const handleConfirmBar = (point: Point2D) => {
    if (!barSelection) return;
    try {
      const tracked = trackBarFromSeed(
        barSelection.grayFrames,
        barSelection.seedFrameIndex,
        point
      );
      const report = assessSuitability(frames, side, true);
      const detection = report.status === 'refused' ? null : detectReps(frames, side);
      const nextReps = detection?.reps ?? [];
      setSuitability(report);
      setBarSamples(tracked);
      setReps(nextReps);
      setIgnoredSegments(detection?.ignored ?? []);
      setMeasurements(
        nextReps.map((rep) => measureRep(frames, tracked, rep, side))
      );
      setSteps((prev) =>
        prev.map((step) =>
          step.id === 'bar'
            ? {
                ...step,
                status: 'done',
                detail: `${tracked.filter((sample) => !sample.lost).length}/${tracked.length} frames tracked`,
              }
            : step
        )
      );
      setBarSelection(null);
      setStage('results');
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Bar tracking or measurement failed.');
      setBarSelection(null);
      setStage('results');
    }
  };

  const handleNoBar = () => {
    setSuitability(assessSuitability(frames, side, false));
    setBarSamples([]);
    setReps([]);
    setIgnoredSegments([]);
    setMeasurements([]);
    setBarSelection(null);
    setStage('results');
  };

  const handleFindingSelect = (finding: RuleFinding) => {
    setActiveFinding(finding);
    setTimelineRepNumber(finding.repNumber);
    seekToTimestamp(finding.evidenceTimestampMs);
  };

  const seekToTimestamp = (timestampMs: number) => {
    setTimelineMs(timestampMs);
    seekNonceRef.current += 1;
    setSeekRequest({ timestampMs, nonce: seekNonceRef.current });
  };

  const handlePlaybackTimeUpdate = useCallback((timestampMs: number) => {
    const now = performance.now();
    if (now - lastTimelineUpdateRef.current < 150) return;
    lastTimelineUpdateRef.current = now;
    setTimelineMs(timestampMs);
  }, []);

  const handleTimelineRepChange = (repNumber: number) => {
    setTimelineRepNumber(repNumber);
    if (compareRepNumber === repNumber) {
      setCompareRepNumber(reps.find((rep) => rep.repNumber !== repNumber)?.repNumber ?? null);
    }
    const rep = reps.find((candidate) => candidate.repNumber === repNumber);
    if (rep) seekToTimestamp(rep.bottomMs);
  };

  const handleExplain = async () => {
    if (!suitability) {
      setExplanationError('The suitability check has not completed.');
      return;
    }
    setExplanationLoading(true);
    setExplanationError(null);
    setExplanation(null);
    explanationAbortRef.current?.abort();
    const controller = new AbortController();
    explanationAbortRef.current = controller;
    try {
      const payload: ExplainPayload = {
        barLoadContext,
        suitability,
        rules,
        reps,
        measurements,
      };
      const response = await fetch('/api/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        const message =
          body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
            ? body.error
            : `Explanation request failed (${response.status}).`;
        throw new Error(message);
      }
      setExplanation(explainResponseSchema.parse(body));
    } catch (error) {
      if (!controller.signal.aborted) {
        setExplanationError(
          error instanceof Error ? error.message : 'Unable to generate an explanation.'
        );
      }
    } finally {
      if (explanationAbortRef.current === controller) {
        explanationAbortRef.current = null;
        setExplanationLoading(false);
      }
    }
  };

  // Kept explicit so previewSide reflects locked side during pose loop
  const [previewSide, setPreviewSideSafe] = useState<Side>('left');

  return (
    <div className="min-h-screen">
      <SiteHeader />

      {stage === 'upload' ? (
        <UploadPanel
          onSelectFile={handleSelectFile}
          barLoadContext={barLoadContext}
          onChangeBarLoad={setBarLoadContext}
          error={uploadError}
        />
      ) : null}

      {stage === 'processing' ? (
        <ProcessingStage
          steps={steps}
          statusMessage={statusMessage}
          progressCurrent={progressCurrent}
          progressTotal={progressTotal}
          previewBitmap={previewBitmap}
          previewPose={previewPose}
          previewSide={previewSide}
          error={procError}
          onCancel={handleReset}
        />
      ) : null}

      {stage === 'bar-confirm' && barSelection ? (
        <BarConfirmationStage
          bitmap={barSelection.bitmap}
          suggestedPoint={barSelection.point}
          candidateScore={barSelection.candidateScore}
          timestampMs={barSelection.timestampMs}
          onConfirm={handleConfirmBar}
          onNoBar={handleNoBar}
          onCancel={handleReset}
        />
      ) : null}

      {stage === 'results' && videoUrl && metadata ? (
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--rule-strong)] pb-4">
            <div>
              <div className="font-mono-num text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
                {barSamples.length > 0
                  ? 'Milestone 2 · Bar, reps & measurements'
                  : 'Milestone 1 · Pose overlay'}
                {' · '}Side: {side} · Backend: {poseBackend}
              </div>
              <h1 className="mt-1 text-2xl font-semibold text-[var(--ink)]">{metadata.name}</h1>
            </div>
            <button
              type="button"
              onClick={handleReset}
              className="rounded-sm border border-[var(--ink)] bg-[var(--paper-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--ink)] hover:text-[var(--paper)]"
            >
              Analyze another video
            </button>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <VideoEvidenceCanvas
                videoUrl={videoUrl}
                frames={frames}
                side={side}
                barSamples={barSamples}
                midfootX={activeMeasurement?.midfootX ?? measurements[0]?.midfootX}
                reps={reps}
                activeFinding={activeFinding}
                activeMeasurement={activeMeasurement}
                compareFrames={compareFrames}
                comparePrimaryRep={compareEnabled ? timelineRep ?? null : null}
                compareRep={compareEnabled ? compareRep ?? null : null}
                compareOffset={compareOffset}
                seekRequest={seekRequest}
                onTimeUpdate={handlePlaybackTimeUpdate}
              />
            </div>
            <aside className="space-y-4 lg:col-span-5">
              {suitability ? (
                <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
                  <div className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                    Suitability gate · {suitability.status}
                  </div>
                  {suitability.issues.length > 0 ? (
                    <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[var(--ink)]">
                      {suitability.issues.map((issue) => (
                        <li key={issue.code}>
                          <strong>{issue.severity === 'refuse' ? 'Refused' : 'Downgraded'}:</strong>{' '}
                          {issue.message}
                          {issue.evidence ? (
                            <span className="mt-0.5 block font-mono-num text-xs text-[var(--ink-muted)]">
                              {issue.evidence}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-sm text-[var(--ink)]">
                      Sampled pose, feet, camera angle, squat motion, and confirmed bar passed the
                      current screening checks.
                    </p>
                  )}
                </section>
              ) : null}

              {analysisError ? (
                <div role="alert" className="rounded-sm border border-[#B3261E] bg-[var(--paper-elevated)] p-4 text-sm text-[#B3261E]">
                  {analysisError}
                </div>
              ) : null}

              <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
                <div className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                  Rep detection · {reps.length} complete {reps.length === 1 ? 'rep' : 'reps'}
                </div>
                {reps.length > 0 ? (
                  <ol className="mt-3 space-y-3">
                    {reps.map((rep, index) => {
                      const measurement = measurements[index];
                      return (
                        <li key={rep.repNumber} className="border-t border-[var(--rule)] pt-3 text-sm">
                          <div className="font-medium text-[var(--ink)]">
                            Rep {rep.repNumber} · {((rep.startMs) / 1000).toFixed(2)}–{(rep.endMs / 1000).toFixed(2)} s
                          </div>
                          <div className="mt-1 font-mono-num text-xs text-[var(--ink-muted)]">
                            Bottom {(rep.bottomMs / 1000).toFixed(2)} s · ROM {rep.romLegLengths.toFixed(2)} leg lengths
                          </div>
                          <div className="mt-1 font-mono-num text-xs text-[var(--ink-muted)]">
                            Depth{' '}
                            {measurement?.depthDiff
                              ? `${measurement.depthDiff.value.toFixed(3)} ± ${measurement.depthDiff.uncertainty.toFixed(3)} leg lengths${measurement.depthDiff.estimated ? ' · estimated' : ''}`
                              : 'Cannot assess'}
                            {' · '}bar tracking lost {((measurement?.barLostFraction ?? 1) * 100).toFixed(0)}%
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="mt-3 text-sm leading-relaxed text-[var(--ink-muted)]">
                    No complete squat rep returned to the standing threshold. Partial, walkout, and
                    racking movement is not counted.
                  </p>
                )}
                {ignoredSegments.length > 0 ? (
                  <p className="mt-3 border-t border-[var(--rule)] pt-3 text-xs leading-relaxed text-[var(--ink-muted)]">
                    Excluded movement: {ignoredSegments.length} segment(s), including{' '}
                    {ignoredSegments.map((segment) => segment.reason.replace('_', ' ')).join(', ')}.
                  </p>
                ) : null}
              </section>

              {reps.length > 0 ? (
                <RepTimeline
                  reps={reps}
                  activeRepNumber={timelineRepNumber}
                  onActiveRepChange={handleTimelineRepChange}
                  currentMs={timelineMs}
                  onSeek={seekToTimestamp}
                  compareEnabled={compareEnabled}
                  onCompareEnabledChange={setCompareEnabled}
                  compareRepNumber={compareRepNumber}
                  onCompareRepChange={setCompareRepNumber}
                  compareUnavailableReason={compareUnavailableReason}
                />
              ) : null}

              <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
                <div className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                  Rule findings · {findings.length}
                </div>
                {rulesLoading ? (
                  <p className="mt-3 text-sm text-[var(--ink-muted)]">Loading rules.yaml…</p>
                ) : null}
                {rulesError ? (
                  <p role="alert" className="mt-3 text-sm text-[#B3261E]">
                    Rulebook error: {rulesError}
                  </p>
                ) : null}
                {!rulesLoading && !rulesError && reps.length > 0 ? (
                  findings.length > 0 ? (
                    <ol className="mt-3 space-y-3">
                      {findings.map((finding) => {
                        const definition = rules.find((rule) => rule.id === finding.ruleId);
                        return (
                          <li key={`${finding.repNumber}-${finding.ruleId}`}>
                            <button
                              type="button"
                              onClick={() => handleFindingSelect(finding)}
                              aria-pressed={activeFinding?.repNumber === finding.repNumber && activeFinding.ruleId === finding.ruleId}
                              className="w-full rounded-sm border border-[var(--rule)] bg-[var(--paper)] p-3 text-left hover:border-[var(--ink)] focus-visible:outline-2"
                            >
                              <span className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-[var(--ink)]">
                                  Rep {finding.repNumber} · {finding.title}
                                </span>
                                <VerdictBadge verdict={finding.verdict} compact />
                              </span>
                              <span className="mt-2 block text-sm leading-relaxed text-[var(--ink)]">
                                {finding.reason}
                              </span>
                              {finding.measurement ? (
                                <span className="mt-2 block font-mono-num text-xs text-[var(--ink-muted)]">
                                  {finding.measurement.value} ± {finding.measurement.uncertainty}{' '}
                                  {finding.measurement.unit}
                                  {finding.measurement.estimated ? ' · estimated' : ''}
                                  {finding.uncertaintyFlipped ? ' · verdict flipped under uncertainty' : ''}
                                </span>
                              ) : null}
                              {finding.toleranceText ? (
                                <span className="mt-1 block text-xs text-[var(--ink-muted)]">
                                  Our tolerance (engineering choice): {finding.toleranceText}
                                  {definition?.ourTolerance
                                    ? ` — ${definition.ourTolerance.reason}`
                                    : ''}
                                </span>
                              ) : null}
                              <span className="mt-1 block font-citation text-xs leading-relaxed text-[var(--ink-muted)]">
                                Source: {finding.sourceValue} · Reference p. {finding.refPages.join(', ')}
                              </span>
                              <span className="mt-2 block font-mono-num text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                                Evidence frame {finding.evidenceFrame} · {(finding.evidenceTimestampMs / 1000).toFixed(3)} s · Select to seek and inspect geometry
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  ) : (
                    <p className="mt-3 text-sm text-[var(--ink-muted)]">
                      No enabled rules are available for these cached measurements.
                    </p>
                  )
                ) : null}
              </section>

              <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
                <div className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                  Explanation · deterministic verdicts remain authoritative
                </div>
                <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
                  Generate a concise explanation from the squat skill, rule metadata, and structured
                  measurements. On request, these measurements and deterministic findings go to this
                  app&rsquo;s server and, if configured, its language-model provider. Video and frames
                  are never sent.
                </p>
                <button
                  type="button"
                  onClick={() => void handleExplain()}
                  disabled={explanationLoading || rulesLoading || !suitability}
                  aria-busy={explanationLoading}
                  className="mt-3 rounded-sm border border-[var(--ink)] bg-[var(--ink)] px-3.5 py-2 text-xs font-medium text-[var(--paper)] hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {explanationLoading ? 'Generating explanation…' : 'Explain findings'}
                </button>
                {explanationError ? (
                  <p role="alert" className="mt-3 text-sm text-[#B3261E]">
                    Explanation unavailable: {explanationError}
                  </p>
                ) : null}
                {explanation ? (
                  <div className="mt-4 border-t border-[var(--rule)] pt-4">
                    <div className="font-mono-num text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                      Source: {explanation.source}
                      {explanation.model ? ` · ${explanation.model}` : ''}
                      {explanation.fallbackReason
                        ? ` · ${explanation.fallbackReason.replaceAll('_', ' ')}`
                        : ''}
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-[var(--ink)]">
                      {explanation.summary}
                    </p>
                    {explanation.topFix ? (
                      <div className="mt-3 border-l-2 border-[var(--ink)] pl-3">
                        <h2 className="text-sm font-semibold text-[var(--ink)]">
                          Top fix · Rep {explanation.topFix.repNumber} · {explanation.topFix.title}
                        </h2>
                        <p className="mt-1 text-sm leading-relaxed text-[var(--ink)]">
                          {explanation.topFix.explanation}
                        </p>
                        <p className="mt-1 text-sm leading-relaxed text-[var(--ink-muted)]">
                          Cue: {explanation.topFix.cue}
                        </p>
                        <p className="mt-1 font-citation text-xs text-[var(--ink-muted)]">
                          Reference p. {explanation.topFix.refPages.join(', ')}
                        </p>
                        {explainedFinding ? (
                          <button
                            type="button"
                            onClick={() => handleFindingSelect(explainedFinding)}
                            className="mt-2 text-xs font-medium text-[var(--ink)] underline underline-offset-2"
                          >
                            Inspect top-fix evidence
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {explanation.repNotes.length > 0 ? (
                      <ul className="mt-3 space-y-2 border-t border-[var(--rule)] pt-3">
                        {explanation.repNotes.map((note) => {
                          const noteFinding = findings.find(
                            (finding) =>
                              finding.repNumber === note.repNumber && finding.ruleId === note.ruleId
                          );
                          return (
                            <li
                              key={`${note.repNumber}-${note.ruleId}`}
                              className="text-sm leading-relaxed text-[var(--ink)]"
                            >
                              <strong>Rep {note.repNumber} · </strong>
                              {note.explanation}{' '}
                              <span className="font-citation text-xs text-[var(--ink-muted)]">
                                (p. {note.refPages.join(', ')})
                              </span>
                              {noteFinding ? (
                                <button
                                  type="button"
                                  onClick={() => handleFindingSelect(noteFinding)}
                                  className="ml-2 text-xs font-medium text-[var(--ink)] underline underline-offset-2"
                                >
                                  Inspect evidence
                                </button>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </section>

              <details className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
                <summary className="cursor-pointer font-medium text-[var(--ink)]">
                  Rulebook · edit tolerance or disable a rule
                </summary>
                <div className="mt-4">
                  <RulebookEditor />
                </div>
              </details>

              <div className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
                <div className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                  Capture summary
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 font-mono-num text-sm">
                  <div>
                    <dt className="text-[11px] text-[var(--ink-muted)]">Frames analyzed</dt>
                    <dd className="font-semibold text-[var(--ink)]">{frames.length}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[var(--ink-muted)]">Measured FPS</dt>
                    <dd className="font-semibold text-[var(--ink)]">{metadata.estimatedFps}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[var(--ink-muted)]">Locked side</dt>
                    <dd className="font-semibold capitalize text-[var(--ink)]">{side}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[var(--ink-muted)]">Bar load</dt>
                    <dd className="font-semibold capitalize text-[var(--ink)]">{barLoadContext}</dd>
                  </div>
                </dl>
              </div>
              <div className="rounded-sm border border-[var(--rule)] bg-[var(--paper)] p-4 text-xs leading-relaxed text-[var(--ink-muted)]">
                <strong className="text-[var(--ink)]">Solid lines</strong> show observed landmarks
                (visibility ≥ 0.55). <strong className="text-[var(--ink)]">Dashed lines</strong>{' '}
                and hollow joint rings show low-visibility / estimated positions (for example,
                behind a bumper plate). Gaps in the tracked bar path are real tracking loss, not
                interpolation. Selecting a finding seeks to its evidence frame; verdict text stays
                on this paper panel, not the dark video stage.
              </div>
            </aside>
          </div>
        </main>
      ) : null}
    </div>
  );
}
