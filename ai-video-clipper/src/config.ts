/**
 * Central configuration. Everything tunable lives here and can be overridden
 * via CLI flags or environment variables. No duration is ever hardcoded —
 * all limits are relative to the probed media duration.
 */
import type { Seconds } from "./types.ts";

export interface ClipLengthProfile {
  /** Target clip length in seconds (soft target used by the LLM prompt). */
  target: Seconds;
  /** Hard minimum clip length. */
  min: Seconds;
  /** Hard maximum clip length. */
  max: Seconds;
}

export interface LLMConfig {
  /** OpenAI-compatible base URL (e.g. https://api.openai.com/v1). */
  baseUrl: string;
  apiKey: string | undefined;
  model: string;
  /** Max transcript seconds per map call (context window guard). */
  mapWindowSeconds: Seconds;
  /** Overlap between consecutive map windows, in seconds. */
  mapOverlapSeconds: Seconds;
  temperature: number;
  maxRetries: number;
}

export interface RenderConfig {
  /** Re-encode (frame accurate) vs stream copy (fast, keyframe aligned). */
  mode: "reencode" | "copy";
  /** Output resolution preset. */
  resolution: "source" | "1080p" | "720p";
  fps: number | null;
  /** Produce 9:16 vertical reframed variants. */
  vertical: boolean;
  /** Burn subtitles into a subtitled variant. */
  burnSubtitles: boolean;
  crf: number;
}

export interface AppConfig {
  clipLength: ClipLengthProfile;
  /** Number of clips to return (global top-N after dedup). */
  clipCount: number;
  /** Overlap dedup threshold (intersection over smaller). */
  dedupOverlap: number;
  llm: LLMConfig;
  render: RenderConfig;
  /** Directory for intermediate + final artifacts. */
  outDir: string;
  /** Temp dir for audio/transcript intermediates. */
  workDir: string;
  /** ffmpeg/ffprobe/yt-dlp binary names. */
  bins: { ffmpeg: string; ffprobe: string; ytdlp: string };
  /** Transcription backend. */
  transcribe: { backend: "openai" | "whisper-cli" | "mock"; model: string; language?: string };
  /** Set true to skip LLM and use heuristic audio/energy scoring only. */
  heuristicOnly: boolean;
}

export function defaultConfig(): AppConfig {
  return {
    clipLength: { target: 45, min: 20, max: 90 },
    clipCount: 5,
    dedupOverlap: 0.5,
    llm: {
      baseUrl: process.env.AIVC_LLM_BASE_URL ?? "https://api.openai.com/v1",
      apiKey: process.env.AIVC_LLM_API_KEY ?? process.env.OPENAI_API_KEY,
      model: process.env.AIVC_LLM_MODEL ?? "gpt-4o-mini",
      mapWindowSeconds: 600, // 10 min of transcript per call
      mapOverlapSeconds: 60,
      temperature: 0.2,
      maxRetries: 4,
    },
    render: {
      mode: "reencode",
      resolution: "1080p",
      fps: null,
      vertical: true,
      burnSubtitles: false,
      crf: 20,
    },
    outDir: process.env.AIVC_OUT_DIR ?? "./out",
    workDir: process.env.AIVC_WORK_DIR ?? "./.aivc-work",
    bins: {
      ffmpeg: process.env.AIVC_FFMPEG ?? "ffmpeg",
      ffprobe: process.env.AIVC_FFPROBE ?? "ffprobe",
      ytdlp: process.env.AIVC_YTDLP ?? "yt-dlp",
    },
    transcribe: {
      backend: (process.env.AIVC_TRANSCRIBE_BACKEND as AppConfig["transcribe"]["backend"]) ?? "openai",
      model: process.env.AIVC_WHISPER_MODEL ?? "whisper-1",
      language: process.env.AIVC_LANGUAGE,
    },
    heuristicOnly: process.env.AIVC_HEURISTIC_ONLY === "1",
  };
}

/** Merge a partial override into the default config (deep for nested groups). */
export function buildConfig(overrides: DeepPartial<AppConfig> = {}): AppConfig {
  const base = defaultConfig();
  return {
    ...base,
    ...overrides,
    clipLength: { ...base.clipLength, ...overrides.clipLength },
    llm: { ...base.llm, ...overrides.llm },
    render: { ...base.render, ...overrides.render },
    bins: { ...base.bins, ...overrides.bins },
    transcribe: { ...base.transcribe, ...overrides.transcribe },
  };
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };