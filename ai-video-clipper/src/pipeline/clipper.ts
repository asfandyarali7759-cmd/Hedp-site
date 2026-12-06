/**
 * Pipeline orchestrator: URL → clips.
 *
 * Stages (each updates Progress):
 *  ingest → probe → audio → transcribe → map(score windows) → reduce(rank+dedup)
 *  → render(cut [+vertical] [+subtitles]) → manifest.
 *
 * Memory stays bounded: media is streamed to disk, audio is chunked, and the
 * transcript is analyzed in overlapping windows. Nothing loads the whole video.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AppConfig } from "../config.ts";
import type { ClipArtifact, ClipResult, ClipCandidate, MediaInfo, Transcript } from "../types.ts";
import { Progress, type ProgressEvent } from "../util/progress.ts";
import { ingest } from "../media/ingest.ts";
import { probeMedia } from "../media/probe.ts";
import { extractAudio, analyzeEnergy, type EnergyPoint } from "../media/audio.ts";
import { cutClip, renderVertical, burnSubtitles, toSrt, clipOutputPath, type SubtitleCue } from "../media/render.ts";
import { transcribe } from "../transcript/transcribe.ts";
import { buildWindows, windowToText } from "../transcript/chunker.ts";
import { scoreWindow } from "../scoring/llm.ts";
import { heuristicCandidates } from "../scoring/heuristics.ts";
import { rankAndDedup } from "../scoring/rank.ts";
import type { Bounds } from "../util/time.ts";

export interface RunOptions {
  url: string;
  config: AppConfig;
  onProgress?: (e: ProgressEvent) => void;
}

export async function runPipeline(opts: RunOptions): Promise<ClipResult> {
  const { config } = opts;
  const progress = new Progress();
  if (opts.onProgress) progress.onProgress(opts.onProgress);
  const t0 = Date.now();

  await mkdir(config.outDir, { recursive: true });
  await mkdir(config.workDir, { recursive: true });

  // 1) Ingest the URL to a local file (streamed to disk).
  const ing = await ingest(opts.url, config.bins, config.workDir, progress);

  // 2) Probe (source of truth for duration/bounds).
  progress.set("probe", 0.5, "Probing media");
  const media: MediaInfo = await probeMedia(config.bins.ffprobe, ing.path, opts.url);
  const bounds: Bounds = {
    duration: media.duration,
    minClip: config.clipLength.min,
    maxClip: config.clipLength.max,
  };
  progress.set("probe", 1, `Duration ${media.duration.toFixed(1)}s ${media.width}x${media.height}`);

  // 3) Extract audio (only if we need transcription or energy).
  progress.set("audio", 0.2, "Extracting audio");
  const audioPath = await extractAudio(config.bins.ffmpeg, ing.path, config.workDir);
  const energy: EnergyPoint[] = await analyzeEnergy(config.bins.ffmpeg, audioPath);
  progress.set("audio", 1, `Energy envelope: ${energy.length} points`);

  // 4) Transcribe.
  progress.set("transcribe", 0.05, "Transcribing");
  const transcript = await transcribe({
    backend: config.transcribe.backend,
    model: config.transcribe.model,
    language: config.transcribe.language,
    ffmpeg: config.bins.ffmpeg,
    audioPath,
    workDir: config.workDir,
    llm: config.llm,
    onProgress: (f, m) => progress.set("transcribe", f, m),
  });
  progress.set("transcribe", 1, `${transcript.segments.length} segments`);

  // 5) Map: score each window (LLM) — or heuristic-only.
  let candidates: ClipCandidate[] = [];
  if (config.heuristicOnly) {
    candidates = heuristicCandidates(transcript, energy, bounds, config.clipCount * 3);
    progress.set("map", 1, `Heuristic candidates: ${candidates.length}`);
  } else {
    const windows = buildWindows(transcript, {
      windowSeconds: config.llm.mapWindowSeconds,
      overlapSeconds: config.llm.mapOverlapSeconds,
    });
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i]!;
      progress.set("map", i / windows.length, `Scoring window ${i + 1}/${windows.length}`);
      try {
        const res = await scoreWindow(
          config.llm,
          {
            clipTarget: config.clipLength.target,
            clipMin: config.clipLength.min,
            clipMax: config.clipLength.max,
            windowStart: w.start,
            windowEnd: w.end,
            videoDuration: media.duration,
            windowText: windowToText(w),
          },
          bounds,
        );
        // Augment energy signal from media analysis.
        for (const c of res.candidates) {
          c.signals.energy = Math.round(energyScore(energy, c.start, c.end));
        }
        candidates.push(...res.candidates);
      } catch (err) {
        // A single failed window must not abort the whole run.
        progress.set("map", (i + 1) / windows.length, `Window ${i + 1} failed: ${(err as Error).message}`);
      }
    }
    progress.set("map", 1, `Raw candidates: ${candidates.length}`);
  }

  // 6) Reduce: rank + dedup.
  progress.set("reduce", 0.5, "Ranking & deduplicating");
  const ranked = rankAndDedup(candidates, {
    clipCount: config.clipCount,
    dedupOverlap: config.dedupOverlap,
    bounds,
  });
  progress.set("reduce", 1, `Final clips: ${ranked.length}`);

  // 7) Render clips.
  const artifacts: ClipArtifact[] = [];
  for (let i = 0; i < ranked.length; i++) {
    const c = ranked[i]!;
    const index = i + 1;
    progress.set("render", i / Math.max(1, ranked.length), `Rendering clip ${index}/${ranked.length}`);
    const out = clipOutputPath(config.outDir, index);
    await cutClip({ ffmpeg: config.bins.ffmpeg, input: ing.path, output: out, start: c.start, end: c.end, render: config.render });

    const art: ClipArtifact = {
      index,
      file: out,
      start: c.start,
      end: c.end,
      duration: c.duration,
      title: c.title,
      hook: c.hook,
      viralScore: c.viralScore,
      reason: c.reason,
    };

    if (config.render.vertical) {
      art.verticalFile = await renderVertical({ ffmpeg: config.bins.ffmpeg, input: ing.path, output: out, start: c.start, end: c.end, render: config.render });
    }
    if (config.render.burnSubtitles) {
      const cues = cuesForClip(transcript, c.start, c.end);
      const srtPath = join(config.workDir, `clip-${index}.srt`);
      await writeFile(srtPath, toSrt(cues), "utf8");
      const subOut = clipOutputPath(config.outDir, index, "subtitled");
      await burnSubtitles(config.bins.ffmpeg, out, srtPath, subOut);
      art.subtitledFile = subOut;
    }
    artifacts.push(art);
  }
  progress.set("render", 1, "Rendered");

  // 8) Manifest.
  const manifest = join(config.outDir, "manifest.json");
  const result: ClipResult = {
    source: media,
    clips: artifacts,
    manifest,
    stats: {
      totalDuration: media.duration,
      windowsAnalyzed: config.heuristicOnly ? 0 : buildWindows(transcript, { windowSeconds: config.llm.mapWindowSeconds, overlapSeconds: config.llm.mapOverlapSeconds }).length,
      rawCandidates: candidates.length,
      afterDedup: ranked.length,
      elapsedMs: Date.now() - t0,
      model: config.heuristicOnly ? "heuristic" : config.llm.model,
    },
  };
  await writeFile(manifest, JSON.stringify(result, null, 2), "utf8");
  progress.set("done", 1, `Wrote ${artifacts.length} clips → ${config.outDir}`);
  return result;
}

function energyScore(energy: EnergyPoint[], start: number, end: number): number {
  const pts = energy.filter((p) => p.t >= start && p.t <= end);
  if (!pts.length) return 0;
  const avg = pts.reduce((a, p) => a + p.value, 0) / pts.length;
  return Math.min(100, Math.max(0, ((avg + 70) / 70) * 100));
}

function cuesForClip(transcript: Transcript, start: number, end: number): SubtitleCue[] {
  return transcript.segments
    .filter((s) => s.end > start && s.start < end)
    .map((s) => ({ start: Math.max(0, s.start - start), end: Math.min(end - start, s.end - start), text: s.text }));
}