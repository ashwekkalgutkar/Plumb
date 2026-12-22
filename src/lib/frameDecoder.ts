export interface DecodedFrame {
  frameIndex: number;
  timestampMs: number; // real media timestamp from requestVideoFrameCallback or seeked currentTime
  width: number;
  height: number;
  bitmap: ImageBitmap;
}

export interface DecodeOptions {
  /** Target step fps (e.g. 30). Actual timestamps always come from the decoded video frame. */
  maxFps?: number;
  /** Cap longest side for pose/tracking decode canvas (keeps coords normalized [0,1]). */
  maxDimension?: number;
  onProgress?: (current: number, totalEstimate: number, timestampMs: number) => void;
  signal?: AbortSignal;
}

export interface GrabFramesOptions {
  maxDimension?: number;
  onProgress?: (current: number, total: number, timestampMs: number) => void;
  signal?: AbortSignal;
}

export async function grabFramesAtTimes(
  videoUrl: string,
  targetTimesSec: number[],
  options: GrabFramesOptions = {}
): Promise<DecodedFrame[]> {
  const maxDimension = options.maxDimension ?? 960;
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const frames: DecodedFrame[] = [];

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(
        () => reject(new Error('Video failed to load for sampled-frame capture.')),
        15000
      );
      video.onloadeddata = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('Could not decode sampled video frames in this browser.'));
      };
      video.src = videoUrl;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        window.clearTimeout(timeout);
        resolve();
      }
    });

    const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(2, Math.round(video.videoWidth * scale));
    const height = Math.max(2, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not initialize canvas for sampled-frame capture.');

    const hasRVFC = typeof (video as HTMLVideoElement & { requestVideoFrameCallback?: unknown })
      .requestVideoFrameCallback === 'function';
    let lastTimestampMs = -1;

    for (const targetSec of targetTimesSec) {
      if (options.signal?.aborted) {
        throw new DOMException('Sampled-frame capture aborted', 'AbortError');
      }
      const mediaTimeSec = await seekAndAwaitFrame(video, targetSec, hasRVFC);
      const timestampMs = Math.round(mediaTimeSec * 1000);
      if (timestampMs <= lastTimestampMs) continue;
      lastTimestampMs = timestampMs;
      context.drawImage(video, 0, 0, width, height);
      const bitmap = await createImageBitmap(canvas);
      frames.push({ frameIndex: frames.length, timestampMs, width, height, bitmap });
      options.onProgress?.(frames.length, targetTimesSec.length, timestampMs);
    }
    return frames;
  } catch (error) {
    for (const frame of frames) frame.bitmap.close();
    throw error;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

/**
 * Deterministic offline frame decoder running 100% in the browser.
 * Steps across the clip and captures each frame via ImageBitmap with its real media timestamp.
 */
export async function decodeVideoFrames(
  videoUrl: string,
  durationSec: number,
  options: DecodeOptions = {}
): Promise<{ frames: DecodedFrame[]; measuredFps: number }> {
  const maxFps = options.maxFps ?? 24;
  const maxDimension = options.maxDimension ?? 960;

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error('Video failed to load for decoding.')), 15000);
    video.onloadeddata = () => {
      window.clearTimeout(t);
      resolve();
    };
    video.onerror = () => {
      window.clearTimeout(t);
      reject(new Error('Could not decode video frames in this browser.'));
    };
    video.src = videoUrl;
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      window.clearTimeout(t);
      resolve();
    }
  });

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const scale = Math.min(1, maxDimension / Math.max(vw, vh));
  const dw = Math.max(2, Math.round(vw * scale));
  const dh = Math.max(2, Math.round(vh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas for frame decoding.');
  }

  const dtSec = 1 / maxFps;
  const totalEstimate = Math.max(1, Math.floor(durationSec / dtSec));
  const frames: DecodedFrame[] = [];
  const hasRVFC = typeof (video as HTMLVideoElement & { requestVideoFrameCallback?: unknown })
    .requestVideoFrameCallback === 'function';

  let lastTimestampMs = -1;
  let frameIndex = 0;

  // Seek just inside the final frame to avoid EOF black frames.
  const endSec = Math.max(0, durationSec - 0.02);

  for (let targetSec = 0; targetSec <= endSec; targetSec += dtSec) {
    if (options.signal?.aborted) {
      for (const f of frames) f.bitmap.close();
      throw new DOMException('Decoding aborted', 'AbortError');
    }

    const mediaTimeSec = await seekAndAwaitFrame(video, targetSec, hasRVFC);
    const timestampMs = Math.round(mediaTimeSec * 1000);

    // Avoid duplicate frames when the target rate exceeds native fps.
    if (timestampMs <= lastTimestampMs && frames.length > 0) {
      continue;
    }
    lastTimestampMs = timestampMs;

    ctx.drawImage(video, 0, 0, dw, dh);
    const bitmap = await createImageBitmap(canvas);

    frames.push({
      frameIndex,
      timestampMs,
      width: dw,
      height: dh,
      bitmap,
    });

    options.onProgress?.(Math.min(totalEstimate, Math.round(targetSec / dtSec) + 1), totalEstimate, timestampMs);
    frameIndex++;
  }

  let measuredFps = maxFps;
  if (frames.length >= 2) {
    const spanSec = (frames[frames.length - 1].timestampMs - frames[0].timestampMs) / 1000;
    if (spanSec > 0) {
      measuredFps = Math.round(((frames.length - 1) / spanSec) * 10) / 10;
    }
  }

  video.removeAttribute('src');
  video.load();

  return { frames, measuredFps };
}

function seekAndAwaitFrame(video: HTMLVideoElement, targetSec: number, hasRVFC: boolean): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let settled = false;
    const finish = (mediaTime: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      resolve(mediaTime);
    };

    const timeout = window.setTimeout(() => finish(video.currentTime), 3500);

    const onError = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      video.removeEventListener('seeked', onSeeked);
      reject(new Error(`Seek error at ${targetSec.toFixed(2)}s`));
    };

    const onSeeked = () => {
      if (hasRVFC) {
        const vWithRvfc = video as HTMLVideoElement & {
          requestVideoFrameCallback: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
        };
        vWithRvfc.requestVideoFrameCallback((_now, meta) => {
          finish(Number.isFinite(meta.mediaTime) ? meta.mediaTime : video.currentTime);
        });
        // Some browsers do not fire rVFC for repeated seeks when paused; resolve shortly via currentTime.
        window.setTimeout(() => finish(video.currentTime), 45);
      } else {
        finish(video.currentTime);
      }
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = Math.min(targetSec, Math.max(0, video.duration - 0.005));
  });
}

/**
 * Grab a single crisp ImageBitmap frame from a video URL at targetSec (for bar confirm preview).
 */
export async function grabSingleFrame(
  videoUrl: string,
  targetSec: number,
  maxDimension = 960
): Promise<{ bitmap: ImageBitmap; width: number; height: number; timestampMs: number }> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = videoUrl;

  await new Promise<void>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error('Timed out loading preview frame.')), 10000);
    video.onloadeddata = () => {
      window.clearTimeout(t);
      resolve();
    };
    video.onerror = () => {
      window.clearTimeout(t);
      reject(new Error('Failed to load preview frame.'));
    };
  });

  const mediaTime = await seekAndAwaitFrame(video, targetSec, false);
  const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
  const w = Math.max(2, Math.round(video.videoWidth * scale));
  const h = Math.max(2, Math.round(video.videoHeight * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.drawImage(video, 0, 0, w, h);
  const bitmap = await createImageBitmap(c);

  video.removeAttribute('src');
  video.load();
  return { bitmap, width: w, height: h, timestampMs: Math.round(mediaTime * 1000) };
}
