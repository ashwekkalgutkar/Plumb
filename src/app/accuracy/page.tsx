'use client';

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import { AlertCircle, Check, ChevronLeft, ChevronRight, Upload } from 'lucide-react';
import { SiteHeader } from '@/components/SiteHeader';
import {
  ACCURACY_POINT_NAMES,
  ACCURACY_SAMPLE_COUNT,
  computeAccuracyReport,
  evenlySpacedAccuracyTimes,
  hasCompleteAccuracyAnnotations,
  isAccuracyAnnotationComplete,
  type AccuracyAnnotation,
  type AccuracyPointName,
  type AccuracyReport,
  type AccuracySample,
  type ManualDepthCall,
} from '@/lib/accuracy';
import { autoDetectBarCenter, bitmapToGrayFrame } from '@/lib/barTracker';
import { grabFramesAtTimes, type DecodedFrame } from '@/lib/frameDecoder';
import { createPoseProvider, selectCameraFacingSide } from '@/lib/poseProvider';
import { probeVideoFile } from '@/lib/probe';
import { assessSuitability } from '@/lib/suitability';
import type { FramePose, Landmark, Point2D, Side, SuitabilityReport } from '@/lib/types';

interface AccuracyImageSample extends AccuracySample {
  bitmap: ImageBitmap;
  pose: FramePose;
  plateConfidence: number;
}

const POINT_LABELS: Record<AccuracyPointName, string> = {
  hip: 'Hip joint center',
  knee: 'Knee joint center',
  ankle: 'Ankle joint center',
  plate: 'Near plate center',
};

function poseLandmark(pose: FramePose, side: Side, name: 'hip' | 'knee' | 'ankle'): Landmark | undefined {
  return pose.landmarks[`${side}_${name}`];
}

function closeFrames(frames: AccuracyImageSample[] | DecodedFrame[]) {
  for (const frame of frames) frame.bitmap.close();
}

function formatMetric(value: number | null): string {
  return value === null ? 'Not enough paired labels' : `${value.toFixed(1)} px`;
}

export default function AccuracyPage() {
  const [samples, setSamples] = useState<AccuracyImageSample[]>([]);
  const [annotations, setAnnotations] = useState<Record<number, AccuracyAnnotation>>({});
  const [currentIndex, setCurrentIndex] = useState(0);
  const [activePoint, setActivePoint] = useState<AccuracyPointName | null>('hip');
  const [keyboardMarker, setKeyboardMarker] = useState<Point2D>({ x: 0.5, y: 0.5 });
  const [keyboardAdjusting, setKeyboardAdjusting] = useState(false);
  const [side, setSide] = useState<Side | null>(null);
  const [videoDimensions, setVideoDimensions] = useState<{ width: number; height: number } | null>(
    null
  );
  const [videoName, setVideoName] = useState('');
  const [stage, setStage] = useState<'idle' | 'capturing' | 'pose' | 'labeling'>('idle');
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<AccuracyReport | null>(null);
  const [suitability, setSuitability] = useState<SuitabilityReport | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const samplesRef = useRef<AccuracyImageSample[]>([]);
  const videoUrlRef = useRef<string | null>(null);

  const currentSample = samples[currentIndex];
  const currentAnnotation = currentSample ? annotations[currentSample.sampleNumber] : undefined;
  const completedCount = samples.reduce((count, sample) => {
    return count + (isAccuracyAnnotationComplete(annotations[sample.sampleNumber]) ? 1 : 0);
  }, 0);
  const complete = hasCompleteAccuracyAnnotations(samples, annotations);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      closeFrames(samplesRef.current);
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !currentSample) return;
    canvas.width = currentSample.bitmap.width;
    canvas.height = currentSample.bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(currentSample.bitmap, 0, 0);

    for (const pointName of ACCURACY_POINT_NAMES) {
      const estimate = currentSample.estimates[pointName];
      const manual = currentAnnotation?.points[pointName];
      if (estimate) {
        const x = estimate.x * canvas.width;
        const y = estimate.y * canvas.height;
        context.beginPath();
        context.setLineDash([4, 3]);
        context.strokeStyle = '#F4F1EA';
        context.lineWidth = Math.max(2, canvas.width / 480);
        context.arc(x, y, Math.max(6, canvas.width / 70), 0, Math.PI * 2);
        context.stroke();
        context.setLineDash([]);
      }
      if (manual) {
        const x = manual.x * canvas.width;
        const y = manual.y * canvas.height;
        context.beginPath();
        context.fillStyle = '#16181D';
        context.strokeStyle = '#F4F1EA';
        context.lineWidth = Math.max(2, canvas.width / 480);
        context.arc(x, y, Math.max(5, canvas.width / 90), 0, Math.PI * 2);
        context.fill();
        context.stroke();
      }
    }
    if (keyboardAdjusting) {
      const x = keyboardMarker.x * canvas.width;
      const y = keyboardMarker.y * canvas.height;
      const radius = Math.max(8, canvas.width / 55);
      context.beginPath();
      context.setLineDash([4, 3]);
      context.strokeStyle = '#F4F1EA';
      context.lineWidth = Math.max(2, canvas.width / 480);
      context.moveTo(x - radius, y);
      context.lineTo(x + radius, y);
      context.moveTo(x, y - radius);
      context.lineTo(x, y + radius);
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.stroke();
      context.setLineDash([]);
    }
  }, [currentAnnotation, currentSample, keyboardMarker, keyboardAdjusting]);

  useEffect(() => {
    setKeyboardMarker({ x: 0.5, y: 0.5 });
    setKeyboardAdjusting(false);
  }, [currentIndex]);

  function clearCurrentVideo() {
    abortRef.current?.abort();
    abortRef.current = null;
    closeFrames(samplesRef.current);
    samplesRef.current = [];
    setSamples([]);
    setAnnotations({});
    setCurrentIndex(0);
    setActivePoint('hip');
    setSide(null);
    setVideoDimensions(null);
    setVideoName('');
    setReport(null);
    setSuitability(null);
    if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    videoUrlRef.current = null;
  }

  async function handleFile(file: File | undefined) {
    if (!file || stage === 'capturing' || stage === 'pose') return;
    clearCurrentVideo();
    setError(null);
    setStage('capturing');
    setStatus('Checking video locally…');

    let capturedFrames: DecodedFrame[] = [];
    let provider: Awaited<ReturnType<typeof createPoseProvider>> | null = null;
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const probe = await probeVideoFile(file);
      if (!probe.ok) throw new Error(probe.error);
      if (controller.signal.aborted) {
        throw new DOMException('Sampled-frame capture aborted', 'AbortError');
      }
      const videoUrl = URL.createObjectURL(file);
      videoUrlRef.current = videoUrl;
      setVideoName(file.name);
      setVideoDimensions({ width: probe.metadata.width, height: probe.metadata.height });

      const targetTimes = evenlySpacedAccuracyTimes(probe.metadata.durationSec);
      capturedFrames = await grabFramesAtTimes(videoUrl, targetTimes, {
        maxDimension: 960,
        signal: controller.signal,
        onProgress: (done, total) => {
          setStatus(`Capturing real video frames ${done} of ${total}…`);
        },
      });
      if (capturedFrames.length !== ACCURACY_SAMPLE_COUNT) {
        throw new Error(
          `The browser returned ${capturedFrames.length} distinct timestamps, not ${ACCURACY_SAMPLE_COUNT}. Choose a longer clip with more distinct frames.`
        );
      }

      setStage('pose');
      setStatus('Loading Pose Landmarker Heavy…');
      provider = await createPoseProvider(setStatus);
      const inputs = capturedFrames.map((frame) => ({
        frameIndex: frame.frameIndex,
        timestampMs: frame.timestampMs,
        width: frame.width,
        height: frame.height,
        bitmap: frame.bitmap,
      }));
      const poses = await provider.processFrames(
        inputs,
        {
          onStatus: setStatus,
          onFrame: (_pose, done, total) => {
            setStatus(`Estimating landmarks on sampled frames ${done} of ${total}…`);
          },
        },
        controller.signal
      );
      if (poses.length !== capturedFrames.length) {
        throw new Error(`Pose inference returned ${poses.length} results for ${capturedFrames.length} frames.`);
      }
      const selectedSide = selectCameraFacingSide(poses);
      const processed = capturedFrames.map((frame, index) => {
        const pose = poses[index];
        const gray = bitmapToGrayFrame(frame.bitmap, frame.frameIndex, frame.timestampMs);
        const plate = autoDetectBarCenter(gray, pose, selectedSide);
        const estimates: AccuracySample['estimates'] = { plate: plate.point };
        const landmarkVisibility: AccuracySample['landmarkVisibility'] = {};
        for (const name of ['hip', 'knee', 'ankle'] as const) {
          const landmark = poseLandmark(pose, selectedSide, name);
          if (landmark) {
            estimates[name] = { x: landmark.x, y: landmark.y };
            landmarkVisibility[name] = landmark.visibility;
          }
        }
        return {
          sampleNumber: frame.frameIndex,
          timestampMs: frame.timestampMs,
          estimates,
          landmarkVisibility,
          bitmap: frame.bitmap,
          pose,
          plateConfidence: plate.confidence,
        };
      });

      samplesRef.current = processed;
      setSamples(processed);
      setSide(selectedSide);
      setCurrentIndex(0);
      setStage('labeling');
      setStatus('All sampled frames are ready for hand-labeling.');
      capturedFrames = [];
    } catch (caught) {
      closeFrames(capturedFrames);
      if (caught instanceof DOMException && caught.name === 'AbortError') {
        setStatus('Processing cancelled.');
      } else {
        setError(caught instanceof Error ? caught.message : 'Could not prepare the accuracy sample.');
        setStatus('');
      }
      setStage('idle');
    } finally {
      provider?.dispose();
      abortRef.current = null;
    }
  }

  function setManualPoint(pointName: AccuracyPointName, x: number, y: number) {
    if (!currentSample) return;
    const sampleNumber = currentSample.sampleNumber;
    const previous = annotations[sampleNumber] ?? { points: {} };
    const points = { ...previous.points, [pointName]: { x, y } };
    const unavailablePoints = { ...previous.unavailablePoints };
    delete unavailablePoints[pointName];
    setAnnotations((existing) => ({
      ...existing,
      [sampleNumber]: { ...previous, points, unavailablePoints },
    }));
    setReport(null);
    setSuitability(null);
    const nextPoint = ACCURACY_POINT_NAMES.find(
      (name) => points[name] === undefined && unavailablePoints[name] !== true
    );
    setActivePoint(nextPoint ?? null);
  }

  function markPointUnavailable(pointName: AccuracyPointName) {
    if (!currentSample) return;
    const sampleNumber = currentSample.sampleNumber;
    const previous = annotations[sampleNumber] ?? { points: {} };
    const points = { ...previous.points };
    delete points[pointName];
    const unavailablePoints: NonNullable<AccuracyAnnotation['unavailablePoints']> = {
      ...previous.unavailablePoints,
      [pointName]: true,
    };
    setAnnotations((existing) => ({
      ...existing,
      [sampleNumber]: { ...previous, points, unavailablePoints },
    }));
    setReport(null);
    setSuitability(null);
    const nextPoint = ACCURACY_POINT_NAMES.find(
      (name) => points[name] === undefined && unavailablePoints[name] !== true
    );
    setActivePoint(nextPoint ?? null);
  }

  function handleCanvasClick(event: MouseEvent<HTMLCanvasElement>) {
    if (!activePoint) return;
    setKeyboardAdjusting(false);
    const bounds = event.currentTarget.getBoundingClientRect();
    setManualPoint(
      activePoint,
      Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
      Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height))
    );
  }

  function handleCanvasKeyDown(event: ReactKeyboardEvent<HTMLCanvasElement>) {
    const deltas: Record<string, Point2D> = {
      ArrowLeft: { x: -0.005, y: 0 },
      ArrowRight: { x: 0.005, y: 0 },
      ArrowUp: { x: 0, y: -0.005 },
      ArrowDown: { x: 0, y: 0.005 },
    };
    const delta = deltas[event.key];
    if (delta) {
      event.preventDefault();
      setKeyboardAdjusting(true);
      const step = event.shiftKey ? 4 : 1;
      setKeyboardMarker((current) => ({
        x: Math.min(1, Math.max(0, current.x + delta.x * step)),
        y: Math.min(1, Math.max(0, current.y + delta.y * step)),
      }));
    } else if ((event.key === 'Enter' || event.key === ' ') && activePoint) {
      event.preventDefault();
      setManualPoint(activePoint, keyboardMarker.x, keyboardMarker.y);
      setKeyboardAdjusting(false);
    }
  }

  function updateDepthCall(depthCall: ManualDepthCall) {
    if (!currentSample) return;
    const sampleNumber = currentSample.sampleNumber;
    const previous = annotations[sampleNumber] ?? { points: {} };
    setAnnotations((existing) => ({
      ...existing,
      [sampleNumber]: { ...previous, depthCall },
    }));
    setReport(null);
    setSuitability(null);
  }

  function goToSample(index: number) {
    const bounded = Math.max(0, Math.min(samples.length - 1, index));
    setCurrentIndex(bounded);
    const annotation = annotations[samples[bounded]?.sampleNumber];
    const nextPoint = ACCURACY_POINT_NAMES.find(
      (name) =>
        annotation?.points[name] === undefined &&
        annotation?.unavailablePoints?.[name] !== true
    );
    setActivePoint(nextPoint ?? null);
  }

  function clearCurrentAnnotation() {
    if (!currentSample) return;
    setAnnotations((existing) => {
      const next = { ...existing };
      delete next[currentSample.sampleNumber];
      return next;
    });
    setActivePoint('hip');
    setReport(null);
    setSuitability(null);
  }

  function calculateReport() {
    if (!complete || !side || !videoDimensions) return;
    const nextSuitability = assessSuitability(
      samples.map((sample) => sample.pose),
      side,
      true
    );
    setSuitability(nextSuitability);
    if (nextSuitability.status === 'refused') {
      setReport(null);
      return;
    }
    setReport(
      computeAccuracyReport(
        samples,
        annotations,
        videoDimensions.width,
        videoDimensions.height
      )
    );
  }

  const pointMetrics = report
    ? ([
        ['hip', 'Hip joint center'],
        ['knee', 'Knee joint center'],
        ['ankle', 'Ankle joint center'],
        ['plate', 'Near plate-center candidate'],
      ] as const)
    : [];

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <div className="font-mono-num text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
          Method &amp; limits · local calibration
        </div>
        <h1 className="mt-1 text-2xl font-semibold text-[var(--ink)]">30-Frame Verification Tool</h1>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-[var(--ink-muted)]">
          Hand-label hip, knee, ankle, near plate center, and a depth call on 30 real video frames.
          The report compares those labels with the local pose and plate-center candidate estimates.
          Mark points unavailable when the image provides no valid label; those samples are
          reported separately, never as zero error. Video never leaves this browser, and no
          accuracy figures appear until all 30 frames are accounted for.
        </p>

        <section className="mt-7 rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-4 sm:p-5">
          <label className="flex cursor-pointer items-center gap-3 text-sm font-medium text-[var(--ink)]">
            <span className="inline-flex h-9 w-9 items-center justify-center border border-[var(--ink)]">
              <Upload className="h-4 w-4" aria-hidden="true" />
            </span>
            <span>{samples.length ? `Replace video${videoName ? ` · ${videoName}` : ''}` : 'Choose a video stored on this device'}</span>
            <input
              type="file"
              accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v"
              className="sr-only"
              disabled={stage === 'capturing' || stage === 'pose'}
              onChange={(event) => {
                void handleFile(event.currentTarget.files?.[0]);
                event.currentTarget.value = '';
              }}
            />
          </label>
          <p className="mt-3 text-xs leading-relaxed text-[var(--ink-muted)]">
            A local file up to 60 seconds / 100 MB. Thirty target times are evenly spaced through the
            clip; each displayed timestamp is the actual decoded media timestamp. Measurements use
            source-video pixel dimensions, even though the preview may be scaled down.
          </p>
          {stage === 'capturing' || stage === 'pose' ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p role="status" className="font-mono-num text-xs text-[var(--ink-muted)]">
                {status}
              </p>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="rounded-sm border border-[var(--rule-strong)] px-3 py-1.5 text-xs text-[var(--ink)] hover:border-[var(--ink)]"
              >
                Cancel
              </button>
            </div>
          ) : status ? (
            <p role="status" className="mt-3 font-mono-num text-xs text-[var(--ink-muted)]">
              {status}
            </p>
          ) : null}
          {error ? (
            <div role="alert" className="mt-4 flex items-start gap-2 border border-[#B3261E] p-3 text-sm text-[#B3261E]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}
        </section>

        {currentSample ? (
          <>
            <section className="mt-7 grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
              <div>
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[var(--ink)]">
                    Sample {currentIndex + 1} of {ACCURACY_SAMPLE_COUNT}
                  </h2>
                  <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                    {((currentSample.timestampMs ?? 0) / 1000).toFixed(3)} s · {completedCount}/30 labeled
                  </span>
                </div>
                <div className="bg-[var(--stage)] p-2">
                  <canvas
                    ref={canvasRef}
                    onClick={handleCanvasClick}
                    onKeyDown={handleCanvasKeyDown}
                    onBlur={() => setKeyboardAdjusting(false)}
                    tabIndex={0}
                    aria-label={`Sample frame ${currentIndex + 1} at ${(currentSample.timestampMs / 1000).toFixed(3)} seconds. Click to set ${activePoint ? POINT_LABELS[activePoint] : 'a selected landmark'}.`}
                    className={`mx-auto block max-h-[68vh] max-w-full ${activePoint ? 'cursor-crosshair' : 'cursor-default'}`}
                  />
                </div>
                <p className="mt-2 text-xs text-[var(--ink-muted)]">
                  Dashed white rings are automated estimates; filled dark markers are your labels.
                  {activePoint
                    ? ` Click to place ${POINT_LABELS[activePoint]}, or focus the image and use arrow keys (Shift + arrow for larger steps), then Enter.`
                    : ' Select a point label to revise it.'}
                </p>
              </div>

              <aside className="space-y-5">
                <div>
                  <h3 className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                    Place labels
                  </h3>
                  <div className="mt-2 grid gap-2">
                    {ACCURACY_POINT_NAMES.map((pointName) => {
                      const markedUnavailable =
                        currentAnnotation?.unavailablePoints?.[pointName] === true;
                      const labeled =
                        currentAnnotation?.points[pointName] !== undefined || markedUnavailable;
                      const selected = activePoint === pointName;
                      return (
                        <button
                          key={pointName}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setActivePoint(pointName)}
                          className={`flex items-center justify-between rounded-sm border px-3 py-2 text-left text-xs ${
                            selected
                              ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]'
                              : 'border-[var(--rule-strong)] bg-[var(--paper)] text-[var(--ink)] hover:border-[var(--ink)]'
                          }`}
                        >
                          <span>
                            {POINT_LABELS[pointName]}
                            {markedUnavailable ? ' · not visible' : ''}
                          </span>
                          {labeled ? <Check className="h-4 w-4" aria-label="Recorded" /> : null}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    disabled={!activePoint}
                    onClick={() => activePoint && markPointUnavailable(activePoint)}
                    className="mt-3 rounded-sm border border-[var(--rule-strong)] px-3 py-2 text-xs text-[var(--ink)] disabled:opacity-40"
                  >
                    Mark {activePoint ? POINT_LABELS[activePoint] : 'selected point'} not visible
                  </button>
                  <button
                    type="button"
                    onClick={clearCurrentAnnotation}
                    className="mt-2 text-xs text-[var(--ink-muted)] underline underline-offset-2"
                  >
                    Clear this frame&rsquo;s labels
                  </button>
                </div>

                <fieldset className="border-t border-[var(--rule)] pt-4">
                  <legend className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                    Manual depth call
                  </legend>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--ink-muted)]">
                    Is the hip crease visibly below the top of the kneecap?
                  </p>
                  <div className="mt-2 grid gap-2">
                    {(
                      [
                        ['below', 'Below'],
                        ['not_below', 'Not below'],
                        ['uncertain', 'Cannot tell'],
                      ] as const
                    ).map(([value, label]) => (
                      <label key={value} className="flex items-center gap-2 text-xs text-[var(--ink)]">
                        <input
                          type="radio"
                          name={`depth-${currentIndex}`}
                          checked={currentAnnotation?.depthCall === value}
                          onChange={() => updateDepthCall(value)}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="border-t border-[var(--rule)] pt-4">
                  <p className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                    Plate candidate confidence
                  </p>
                  <p className="mt-1 font-mono-num text-sm text-[var(--ink)]">
                    {currentSample.plateConfidence.toFixed(2)}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-muted)]">
                    Detector score, not a calibrated probability. This measures the per-frame
                    candidate, not the subsequent bar tracker.
                  </p>
                </div>
              </aside>
            </section>

            <nav aria-label="Accuracy sample frames" className="mt-5 flex items-center justify-between gap-3 border-y border-[var(--rule-strong)] py-3">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => goToSample(currentIndex - 1)}
                className="inline-flex items-center gap-1 rounded-sm border border-[var(--rule-strong)] px-3 py-2 text-xs text-[var(--ink)] disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                Previous
              </button>
              <div className="flex max-w-[68%] flex-wrap justify-center gap-1">
                {samples.map((sample, index) => {
                    const labeled = isAccuracyAnnotationComplete(annotations[sample.sampleNumber]);
                  return (
                    <button
                      key={sample.sampleNumber}
                      type="button"
                      aria-label={`Go to sample ${index + 1}${labeled ? ', labeled' : ', incomplete'}`}
                      aria-current={index === currentIndex ? 'step' : undefined}
                      onClick={() => goToSample(index)}
                      className={`h-7 min-w-7 rounded-sm border px-1 font-mono-num text-[10px] ${
                        index === currentIndex
                          ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]'
                          : labeled
                            ? 'border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)]'
                            : 'border-[var(--rule-strong)] bg-[var(--paper)] text-[var(--ink-muted)]'
                      }`}
                    >
                      {index + 1}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={currentIndex === samples.length - 1}
                onClick={() => goToSample(currentIndex + 1)}
                className="inline-flex items-center gap-1 rounded-sm border border-[var(--rule-strong)] px-3 py-2 text-xs text-[var(--ink)] disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </nav>

            <section className="mt-7 rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ink)]">Computed report</h2>
                  <p className="mt-1 text-xs text-[var(--ink-muted)]">
                    {complete
                      ? 'All 30 frames are labeled. Suitability is checked before metrics are shown.'
                      : `Complete every point and depth call to enable the report (${completedCount}/30 complete).`}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!complete}
                  onClick={calculateReport}
                  className="rounded-sm border border-[var(--ink)] bg-[var(--ink)] px-4 py-2 text-xs font-medium text-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Compute report
                </button>
              </div>

              {suitability ? (
                <div
                  role={suitability.status === 'refused' ? 'alert' : 'status'}
                  className="mt-4 border border-[var(--rule-strong)] bg-[var(--paper)] p-3 text-xs leading-relaxed text-[var(--ink)]"
                >
                  <strong className="font-semibold">
                    Suitability: {suitability.status === 'ok' ? 'Suitable' : suitability.status === 'downgraded' ? 'Downgraded' : 'Refused'}
                  </strong>
                  {suitability.issues.length ? (
                    <ul className="mt-2 list-disc space-y-1 pl-5">
                      {suitability.issues.map((issue, index) => (
                        <li key={`${issue.code}-${index}`}>
                          {issue.message}
                          {issue.evidence ? ` Evidence: ${issue.evidence}` : ''}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1">No suitability issues were detected in the sampled frames.</p>
                  )}
                </div>
              ) : null}

              {report ? (
                <div className="mt-5 space-y-5">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="border border-[var(--rule)] bg-[var(--paper)] p-3">
                      <h3 className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                        Point error · source-resolution pixels
                      </h3>
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-muted)]">
                        Mean and median Euclidean distance between hand labels and estimates. Low-visibility estimates are included and counted separately.
                      </p>
                      <dl className="mt-3 space-y-2">
                        {pointMetrics.map(([key, label]) => {
                          const metric = report.pointErrors[key];
                          return (
                            <div key={key} className="grid grid-cols-[1fr_auto] gap-x-3 text-xs">
                              <dt className="font-medium text-[var(--ink)]">{label}</dt>
                              <dd className="font-mono-num text-right text-[var(--ink)]">
                                {formatMetric(metric.meanPx)} mean
                              </dd>
                              <dd className="col-span-2 text-[11px] text-[var(--ink-muted)]">
                                Median {formatMetric(metric.medianPx)} · {metric.compared} compared · {metric.estimateUnavailable} estimates unavailable · {metric.manualUnavailable} manually marked not visible
                                {metric.lowVisibility ? ` · ${metric.lowVisibility} low-visibility estimates` : ''}
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    </div>
                    <div className="border border-[var(--rule)] bg-[var(--paper)] p-3">
                      <h3 className="font-mono-num text-[11px] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                        Depth-call agreement
                      </h3>
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-muted)]">
                        Automated comparison uses hip and knee joint-center vertical order as a proxy, not the hip crease or kneecap surface.
                      </p>
                      <p className="mt-3 font-mono-num text-xl text-[var(--ink)]">
                        {report.depthAgreement.agreementPercent === null
                          ? 'Not enough paired labels'
                          : `${report.depthAgreement.agreementPercent.toFixed(1)}%`}
                      </p>
                      <p className="mt-1 text-xs text-[var(--ink-muted)]">
                        {report.depthAgreement.matches} matched / {report.depthAgreement.compared} comparable calls
                      </p>
                      <p className="mt-2 text-[11px] text-[var(--ink-muted)]">
                        {report.depthAgreement.disagreements} disagreed · {report.depthAgreement.manualUncertain} manually uncertain · {report.depthAgreement.estimateUnavailable} estimate unavailable
                      </p>
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--ink-muted)]">
                    This is a report for this video and these annotations only; it is not a generalized accuracy claim. Side locked for all samples: {side}. Video: {videoName}. No frames or labels were uploaded.
                  </p>
                </div>
              ) : suitability?.status === 'refused' ? (
                <p className="mt-4 text-sm text-[var(--ink)]">
                  Accuracy metrics are withheld because the suitability gate refused this sampled video.
                </p>
              ) : null}
            </section>
          </>
        ) : (
          <div className="mt-7 border border-dashed border-[var(--rule-strong)] p-6 text-sm leading-relaxed text-[var(--ink-muted)]">
            Select a video to capture 30 timestamped frames and run local landmark estimation. The tool will not upload, retain, or publish your video or annotations.
          </div>
        )}
      </main>
    </div>
  );
}
