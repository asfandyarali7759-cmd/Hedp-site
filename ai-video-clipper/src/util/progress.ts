/**
 * Lightweight progress tracker with named phases and weighted overall %.
 * Consumers (CLI, server, logs) subscribe via onProgress.
 */

export type Phase =
  | "ingest"
  | "probe"
  | "audio"
  | "transcribe"
  | "map"
  | "reduce"
  | "render"
  | "done";

const WEIGHTS: Record<Phase, number> = {
  ingest: 15,
  probe: 2,
  audio: 8,
  transcribe: 30,
  map: 25,
  reduce: 5,
  render: 15,
  done: 0,
};

const ORDER: Phase[] = ["ingest", "probe", "audio", "transcribe", "map", "reduce", "render", "done"];

export interface ProgressEvent {
  phase: Phase;
  /** 0..1 within the phase. */
  fraction: number;
  /** 0..100 overall. */
  overall: number;
  message: string;
}

export type ProgressListener = (e: ProgressEvent) => void;

export class Progress {
  private listeners = new Set<ProgressListener>();
  private phase: Phase = "ingest";
  private fraction = 0;
  private message = "";

  onProgress(fn: ProgressListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private overallFor(phase: Phase, fraction: number): number {
    const idx = ORDER.indexOf(phase);
    let done = 0;
    for (let i = 0; i < idx; i++) done += WEIGHTS[ORDER[i]!]!;
    return Math.min(100, done + WEIGHTS[phase] * clamp01(fraction));
  }

  set(phase: Phase, fraction: number, message: string): void {
    this.phase = phase;
    this.fraction = clamp01(fraction);
    this.message = message;
    const e: ProgressEvent = {
      phase,
      fraction: this.fraction,
      overall: this.overallFor(phase, this.fraction),
      message,
    };
    for (const fn of this.listeners) {
      try {
        fn(e);
      } catch {
        /* listener errors must not break the pipeline */
      }
    }
  }

  get current(): ProgressEvent {
    return {
      phase: this.phase,
      fraction: this.fraction,
      overall: this.overallFor(this.phase, this.fraction),
      message: this.message,
    };
  }
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}