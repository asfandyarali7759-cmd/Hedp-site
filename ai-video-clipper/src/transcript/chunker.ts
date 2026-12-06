/**
 * Sliding-window chunker for map-reduce analysis.
 *
 * Long transcripts (hours) are split into overlapping time windows so no
 * context is lost at boundaries. Each window carries a short *preceding
 * context* tail (not scored, only for coherence) plus the window body that the
 * LLM scores. Overlap ensures a clip spanning a boundary is still fully
 * contained in at least one window.
 */
import type { Transcript, TranscriptSegment, Seconds } from "../types.ts";

export interface Window {
  index: number;
  /** Absolute window bounds. */
  start: Seconds;
  end: Seconds;
  /** Segments inside [start,end] (the scored body). */
  body: TranscriptSegment[];
  /** A few segments before start, for context only. */
  context: TranscriptSegment[];
}

export interface ChunkOptions {
  windowSeconds: Seconds;
  overlapSeconds: Seconds;
}

export function buildWindows(transcript: Transcript, opts: ChunkOptions): Window[] {
  const segs = transcript.segments;
  if (segs.length === 0) return [];
  const total = segs.at(-1)!.end;
  const win = Math.max(30, opts.windowSeconds);
  const overlap = Math.min(Math.max(0, opts.overlapSeconds), win - 1);

  const windows: Window[] = [];
  let start = 0;
  let index = 0;
  while (start < total) {
    const end = Math.min(total, start + win);
    const body = segs.filter((s) => s.end > start && s.start < end);
    const context = segs.filter((s) => s.end <= start).slice(-3);
    windows.push({ index: index++, start, end, body, context });
    if (end >= total) break;
    start += win - overlap;
  }
  return windows;
}

/** Render a window into the plain text block used inside the LLM prompt. */
export function windowToText(win: Window): string {
  const ctx = win.context.map((s) => `[${fmt(s.start)}] ${s.text}`).join("\n");
  const body = win.body.map((s) => `[${fmt(s.start)}] ${s.text}`).join("\n");
  return `${ctx ? `CONTEXT (do not score):\n${ctx}\n\n` : ""}WINDOW (${fmt(win.start)}–${fmt(win.end)}):\n${body}`;
}

function fmt(s: Seconds): string {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}