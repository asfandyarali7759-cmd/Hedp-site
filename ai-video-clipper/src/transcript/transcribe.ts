/**
 * Transcription backends. All return a Transcript with absolute timestamps.
 *
 *  - openai: chunk the extracted WAV into <=25 MB mp3 slices, POST each to
 *    /audio/transcriptions (verbose_json), offset timestamps by slice start.
 *    This keeps memory bounded and works for multi-hour media.
 *  - whisper-cli: shell out to whisper.cpp's `main`/`whisper-cli`.
 *  - mock: deterministic transcript for demos/tests (no network).
 */
import { join } from "node:path";
import { runOrThrow } from "../util/exec.ts";
import type { Transcript, TranscriptSegment, Seconds } from "../types.ts";
import type { LLMConfig } from "../config.ts";

export interface TranscribeOptions {
  backend: "openai" | "whisper-cli" | "mock";
  model: string;
  language?: string;
  ffmpeg: string;
  audioPath: string;
  workDir: string;
  llm: LLMConfig;
  /** Chunk length in seconds for the openai backend. */
  chunkSeconds?: Seconds;
  onProgress?: (fraction: number, message: string) => void;
}

export async function transcribe(opts: TranscribeOptions): Promise<Transcript> {
  switch (opts.backend) {
    case "mock":
      return mockTranscript();
    case "whisper-cli":
      return transcribeWhisperCli(opts);
    case "openai":
      return transcribeOpenAI(opts);
  }
}

async function transcribeOpenAI(opts: TranscribeOptions): Promise<Transcript> {
  const chunkSeconds = opts.chunkSeconds ?? 600; // 10 min slices
  const slices = await segmentAudio(opts.ffmpeg, opts.audioPath, opts.workDir, chunkSeconds);
  const segments: TranscriptSegment[] = [];
  let id = 0;
  let language: string | null = null;

  for (let i = 0; i < slices.length; i++) {
    const slice = slices[i]!;
    opts.onProgress?.((i + 1) / slices.length, `Transcribing slice ${i + 1}/${slices.length}`);
    const json = await callWhisper(opts.llm, slice.path, opts.model, opts.language);
    language ??= json.language ?? null;
    for (const s of json.segments ?? []) {
      segments.push({
        id: id++,
        start: round3(slice.offset + (s.start ?? 0)),
        end: round3(slice.offset + (s.end ?? 0)),
        text: (s.text ?? "").trim(),
      });
    }
  }
  segments.sort((a, b) => a.start - b.start);
  return { segments, language, text: segments.map((s) => s.text).join(" ") };
}

interface WhisperSegment {
  start?: number;
  end?: number;
  text?: string;
}
interface WhisperResponse {
  language?: string;
  segments?: WhisperSegment[];
  text?: string;
}

async function callWhisper(
  llm: LLMConfig,
  audioPath: string,
  model: string,
  language?: string,
): Promise<WhisperResponse> {
  if (!llm.apiKey) throw new Error("No LLM API key set (AIVC_LLM_API_KEY / OPENAI_API_KEY).");
  const form = new FormData();
  const { readFile } = await import("node:fs/promises");
  const buf = await readFile(audioPath);
  form.append("file", new Blob([buf]), "audio.mp3");
  form.append("model", model);
  form.append("response_format", "verbose_json");
  if (language) form.append("language", language);

  const res = await fetch(`${llm.baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${llm.apiKey}` },
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Transcription failed ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  return (await res.json()) as WhisperResponse;
}

interface AudioSlice {
  path: string;
  offset: Seconds;
}

/** Split a WAV into mp3 slices (small enough for the 25 MB API limit). */
async function segmentAudio(
  ffmpeg: string,
  audioPath: string,
  workDir: string,
  chunkSeconds: Seconds,
): Promise<AudioSlice[]> {
  const pattern = join(workDir, "slice-%03d.mp3");
  await runOrThrow(ffmpeg, {
    args: [
      "-y", "-hide_banner", "-loglevel", "error",
      "-i", audioPath,
      "-f", "segment", "-segment_time", String(chunkSeconds),
      "-c:a", "libmp3lame", "-b:a", "64k",
      pattern,
    ],
    timeoutMs: 30 * 60_000,
  });
  const { readdir } = await import("node:fs/promises");
  const files = (await readdir(workDir)).filter((f) => /^slice-\d+\.mp3$/.test(f)).sort();
  return files.map((f, i) => ({ path: join(workDir, f), offset: i * chunkSeconds }));
}

async function transcribeWhisperCli(opts: TranscribeOptions): Promise<Transcript> {
  // Expects whisper.cpp binary that writes JSON with segments.
  const outBase = join(opts.workDir, "whisper-out");
  await runOrThrow("whisper-cli", {
    args: [
      "-m", opts.model,
      "-f", opts.audioPath,
      "-l", opts.language ?? "auto",
      "-oj", "-of", outBase,
    ],
    timeoutMs: 60 * 60_000,
  });
  const { readFile } = await import("node:fs/promises");
  const raw = await readFile(`${outBase}.json`, "utf8");
  const parsed = JSON.parse(raw) as { segments?: WhisperSegment[]; language?: string };
  const segments: TranscriptSegment[] = (parsed.segments ?? []).map((s, i) => ({
    id: i,
    start: round3(s.start ?? 0),
    end: round3(s.end ?? 0),
    text: (s.text ?? "").trim(),
  }));
  return { segments, language: parsed.language ?? null, text: segments.map((s) => s.text).join(" ") };
}

function mockTranscript(): Transcript {
  // A tiny synthetic "podcast" transcript used by the demo & tests.
  const lines: Array<[number, number, string]> = [
    [0, 6, "Welcome back to the show, today we are talking about something wild."],
    [6, 14, "Most people think success is about working harder, but that is completely wrong."],
    [14, 22, "The real secret is leverage, and nobody wants to tell you this."],
    [22, 30, "I lost everything twice before I figured this out."],
    [30, 40, "Here is the one thing that changed my life forever, and it is free."],
    [40, 50, "So anyway, let's take a quick sponsor break and then we continue."],
    [50, 62, "The contrarian truth is that your biggest weakness is actually your superpower."],
    [62, 72, "That is the punchline, and it is going to blow your mind."],
  ];
  const segments = lines.map(([start, end, text], id) => ({ id, start, end, text }));
  return { segments, language: "en", text: segments.map((s) => s.text).join(" ") };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}