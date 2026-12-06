/**
 * Accurate cutting & optional vertical (9:16) reframing + subtitle burn.
 *
 * Cutting:
 *  - "reencode": frame-accurate (libx264 + aac). Slower, exact boundaries.
 *  - "copy": stream copy, keyframe-aligned (fast, boundaries snap to keyframes).
 *
 * Vertical reframe (9:16):
 *  - blurred-background pad (keeps full frame, fills vertical canvas) — the
 *    standard Shorts/Reels look.
 *
 * Subtitles: an SRT is generated from the clip's transcript window and burned
 * with the subtitles filter (or exported as a sidecar .srt).
 */
import { join } from "node:path";
import { runOrThrow } from "../util/exec.ts";
import { secondsToTimestamp } from "../util/time.ts";
import type { Seconds } from "../types.ts";
import type { RenderConfig } from "../config.ts";

export interface CutOptions {
  ffmpeg: string;
  input: string;
  output: string;
  start: Seconds;
  end: Seconds;
  render: RenderConfig;
}

function targetHeight(render: RenderConfig, srcHeight: number): number {
  if (render.resolution === "720p") return 720;
  if (render.resolution === "1080p") return 1080;
  return srcHeight || 1080;
}

export async function cutClip(opts: CutOptions): Promise<void> {
  const { ffmpeg, input, output, start, end, render } = opts;
  const duration = end - start;

  const args: string[] = ["-y", "-hide_banner", "-loglevel", "error"];
  // -ss before -i = fast seek; reencode gives frame accuracy.
  if (render.mode === "copy") {
    args.push("-ss", String(start), "-i", input, "-t", String(duration), "-c", "copy");
  } else {
    args.push("-ss", String(start), "-i", input, "-t", String(duration));
    args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", String(render.crf));
    args.push("-c:a", "aac", "-b:a", "160k");
    args.push("-movflags", "+faststart");
    if (render.fps) args.push("-r", String(render.fps));
    args.push(...scaleFilter(render, opts));
  }
  args.push(output);
  await runOrThrow(ffmpeg, { args, timeoutMs: 15 * 60_000 });
}

function scaleFilter(render: RenderConfig, _opts: CutOptions): string[] {
  if (render.resolution === "source") return [];
  const h = render.resolution === "720p" ? 720 : 1080;
  // Scale to target height, keep aspect, force even dims.
  return ["-vf", `scale=-2:${h}`];
}

/**
 * Produce a 9:16 vertical variant with blurred background fill.
 * Output canvas is 1080x1920 (or 720x1280).
 */
export async function renderVertical(opts: CutOptions): Promise<string> {
  const { ffmpeg, input, start, end, render } = opts;
  const base = opts.output.replace(/\.[^.]+$/, "");
  const out = `${base}-vertical.mp4`;
  const H = render.resolution === "720p" ? 1280 : 1920;
  const W = Math.round((H * 9) / 16 / 2) * 2; // even
  const duration = end - start;

  const filter =
    `[0:v]split=2[bg][fg];` +
    `[bg]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:5[bgb];` +
    `[fg]scale=${W}:${H}:force_original_aspect_ratio=decrease[fgs];` +
    `[bgb][fgs]overlay=(W-w)/2:(H-h)/2[v]`;

  const args = [
    "-y", "-hide_banner", "-loglevel", "error",
    "-ss", String(start), "-i", input, "-t", String(duration),
    "-filter_complex", filter,
    "-map", "[v]", "-map", "0:a?",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", String(render.crf),
    "-c:a", "aac", "-b:a", "160k",
    "-movflags", "+faststart",
    out,
  ];
  await runOrThrow(ffmpeg, { args, timeoutMs: 15 * 60_000 });
  return out;
}

export interface SubtitleCue {
  start: Seconds;
  end: Seconds;
  text: string;
}

/** Render a minimal SRT from cues (times relative to clip start). */
export function toSrt(cues: SubtitleCue[]): string {
  const ts = (s: Seconds) => secondsToTimestamp(s).replace(".", ",");
  return cues
    .map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.text}\n`)
    .join("\n");
}

/** Burn subtitles into a new file using the subtitles filter. */
export async function burnSubtitles(
  ffmpeg: string,
  input: string,
  srtPath: string,
  output: string,
  timeoutMs = 15 * 60_000,
): Promise<void> {
  const escaped = srtPath.replace(/\\/g, "/").replace(/:/g, "\\:");
  await runOrThrow(ffmpeg, {
    args: [
      "-y", "-hide_banner", "-loglevel", "error",
      "-i", input,
      "-vf", `subtitles='${escaped}'`,
      "-c:a", "copy",
      output,
    ],
    timeoutMs,
  });
}

export function clipOutputPath(outDir: string, index: number, kind: "clip" | "vertical" | "subtitled" = "clip"): string {
  const suffix = kind === "clip" ? "" : `-${kind}`;
  return join(outDir, `clip-${String(index).padStart(2, "0")}${suffix}.mp4`);
}