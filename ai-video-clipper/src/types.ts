/**
 * Domain types shared across the pipeline.
 * Canonical time unit is float seconds (see util/time.ts).
 */

export type Seconds = number;

export interface MediaInfo {
  path: string;
  duration: Seconds;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec: string | null;
  audioCodec: string | null;
  sizeBytes: number;
  sourceUrl?: string;
}

/** A timed chunk of transcript produced by the transcriber. */
export interface TranscriptSegment {
  id: number;
  start: Seconds;
  end: Seconds;
  text: string;
}

export interface Transcript {
  segments: TranscriptSegment[];
  language: string | null;
  /** Full text, space-joined (may be large for 4h media — used for chunk windows). */
  text: string;
}

/** One scored clip candidate emitted by the map stage or final list. */
export interface ClipCandidate {
  start: Seconds;
  end: Seconds;
  duration: Seconds;
  title: string;
  hook: string;
  summary: string;
  reason: string;
  /** 0..100 composite virality score. */
  viralScore: number;
  /** Component sub-scores, 0..100 each, for explainability. */
  signals: ScoreSignals;
  /** Which stage produced it. */
  source: "llm" | "heuristic" | "merged";
}

export interface ScoreSignals {
  hookStrength: number;
  emotionalPeak: number;
  contrarian: number;
  punchline: number;
  takeaway: number;
  narrativeTension: number;
  /** Audio/visual energy 0..100 (optional, from media analysis). */
  energy: number;
}

/** Final clip artifact written to disk. */
export interface ClipArtifact {
  index: number;
  file: string;
  start: Seconds;
  end: Seconds;
  duration: Seconds;
  title: string;
  hook: string;
  viralScore: number;
  reason: string;
  verticalFile?: string;
  subtitledFile?: string;
}

export interface ClipResult {
  source: MediaInfo;
  clips: ClipArtifact[];
  manifest: string;
  stats: PipelineStats;
}

export interface PipelineStats {
  totalDuration: Seconds;
  windowsAnalyzed: number;
  rawCandidates: number;
  afterDedup: number;
  elapsedMs: number;
  model: string;
}