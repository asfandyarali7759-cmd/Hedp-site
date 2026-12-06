/**
 * Time normalization & validation utilities.
 *
 * Canonical internal representation: seconds as a float (e.g. 3725.250).
 * External / human representation: "HH:MM:SS.mmm".
 * All timestamps crossing a module boundary are normalized to float seconds
 * and validated against the media duration before use.
 */

export type Seconds = number;

const MS_IN_S = 1000;

/** Format float seconds as HH:MM:SS.mmm (hours can exceed 99 for 4h+ media). */
export function secondsToTimestamp(totalSeconds: Seconds): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    throw new RangeError(`Invalid seconds value: ${totalSeconds}`);
  }
  const clamped = Math.round(totalSeconds * MS_IN_S) / MS_IN_S; // normalize to ms
  const ms = Math.round((clamped - Math.floor(clamped)) * MS_IN_S);
  const whole = Math.floor(clamped);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}.${pad(ms, 3)}`;
}

/** Parse "HH:MM:SS.mmm", "MM:SS", or raw seconds into float seconds. */
export function timestampToSeconds(value: string | number): Seconds {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) throw new RangeError(`Bad seconds: ${value}`);
    return value;
  }
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const parts = trimmed.split(":");
  if (parts.length < 2 || parts.length > 3) {
    throw new RangeError(`Unrecognized timestamp: "${value}"`);
  }
  let seconds = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isFinite(n) || n < 0) throw new RangeError(`Bad part in "${value}"`);
    seconds = seconds * 60 + n;
  }
  return seconds;
}

function pad(n: number, width: number): string {
  return String(Math.floor(n)).padStart(width, "0");
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export interface Bounds {
  /** Total media duration in seconds. */
  duration: Seconds;
  /** Minimum allowed clip length. */
  minClip: Seconds;
  /** Maximum allowed clip length. */
  maxClip: Seconds;
}

export interface ValidationResult {
  ok: boolean;
  start: Seconds;
  end: Seconds;
  duration: Seconds;
  errors: string[];
}

/**
 * Validate & normalize a candidate's timestamps against the media bounds.
 * Enforces: ordering, in-bounds, min/max length. Does NOT mutate the input.
 */
export function validateTimestamps(
  startRaw: number | string,
  endRaw: number | string,
  bounds: Bounds,
): ValidationResult {
  const errors: string[] = [];
  let start = timestampToSeconds(startRaw);
  let end = timestampToSeconds(endRaw);

  if (start > end) {
    errors.push(`start (${start}) > end (${end})`);
    [start, end] = [end, start]; // attempt recovery
  }
  if (start < 0) {
    errors.push(`start ${start} < 0`);
    start = 0;
  }
  if (end > bounds.duration) {
    errors.push(`end ${end} > duration ${bounds.duration}`);
    end = bounds.duration;
  }
  const duration = end - start;
  if (duration < bounds.minClip) errors.push(`duration ${duration.toFixed(2)} < min ${bounds.minClip}`);
  if (duration > bounds.maxClip) errors.push(`duration ${duration.toFixed(2)} > max ${bounds.maxClip}`);

  // Normalize to ms precision to avoid float drift in ffmpeg args.
  start = Math.round(start * MS_IN_S) / MS_IN_S;
  end = Math.round(end * MS_IN_S) / MS_IN_S;

  return { ok: errors.length === 0, start, end, duration: end - start, errors };
}

/** 1D interval overlap ratio (intersection over the smaller interval). */
export function overlapRatio(
  a: { start: Seconds; end: Seconds },
  b: { start: Seconds; end: Seconds },
): number {
  const inter = Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
  const minLen = Math.min(a.end - a.start, b.end - b.start);
  return minLen <= 0 ? 0 : inter / minLen;
}