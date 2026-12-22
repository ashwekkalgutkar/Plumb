import type { VideoMetadata } from './types';

export const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_VIDEO_DURATION_SEC = 60;
export const SUPPORTED_MIME_PREFIXES = ['video/mp4', 'video/webm', 'video/quicktime'];
export const SUPPORTED_EXTENSIONS = ['.mp4', '.webm', '.mov', '.m4v'];

export interface ProbeResult {
  ok: true;
  metadata: VideoMetadata;
}

export interface ProbeError {
  ok: false;
  error: string;
  code: 'unsupported_format' | 'file_too_large' | 'too_long' | 'corrupt_or_unplayable';
}

export function validateVideoFileBasics(file: { name: string; size: number; type: string }): ProbeError | null {
  const lower = file.name.toLowerCase();
  const extOk = SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
  const mimeOk =
    file.type === '' || SUPPORTED_MIME_PREFIXES.some((prefix) => file.type.startsWith(prefix));

  if (!extOk && !mimeOk) {
    return {
      ok: false,
      code: 'unsupported_format',
      error: `Unsupported file format ("${file.type || file.name}"). Use MP4 (H.264), WebM, or MOV.`,
    };
  }

  if (file.size > MAX_VIDEO_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      code: 'file_too_large',
      error: `File is ${mb} MB, above the 100 MB limit. Trim or compress the clip and try again.`,
    };
  }

  return null;
}

/**
 * Probe video metadata strictly in the browser using an HTMLVideoElement.
 * Video bytes never leave the device.
 */
export async function probeVideoFile(file: File): Promise<ProbeResult | ProbeError> {
  const basicError = validateVideoFileBasics(file);
  if (basicError) return basicError;

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Timed out reading video metadata.')), 10000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('Browser could not decode this video file.'));
      };
      video.src = url;
    });

    const durationSec = video.duration;
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      return {
        ok: false,
        code: 'corrupt_or_unplayable',
        error: 'Could not read a valid video duration. Try re-exporting as H.264 MP4.',
      };
    }

    if (durationSec > MAX_VIDEO_DURATION_SEC + 0.5) {
      return {
        ok: false,
        code: 'too_long',
        error: `Video is ${durationSec.toFixed(1)} s, above the ${MAX_VIDEO_DURATION_SEC} s limit. Trim to one set and try again.`,
      };
    }

    if (video.videoWidth === 0 || video.videoHeight === 0) {
      return {
        ok: false,
        code: 'corrupt_or_unplayable',
        error: 'Video stream has zero width or height. It may be audio-only or use an unsupported codec.',
      };
    }

    return {
      ok: true,
      metadata: {
        name: file.name,
        sizeBytes: file.size,
        mimeType: file.type || 'video/mp4',
        durationSec,
        width: video.videoWidth,
        height: video.videoHeight,
        estimatedFps: 30, // refined during actual frame decode from real timestamps
      },
    };
  } catch (err) {
    return {
      ok: false,
      code: 'corrupt_or_unplayable',
      error: err instanceof Error ? err.message : 'Unable to read video file.',
    };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
