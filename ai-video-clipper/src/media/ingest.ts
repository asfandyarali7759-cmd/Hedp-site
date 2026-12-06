/**
 * Ingestion: turn a user-supplied *video URL* into a local media file.
 *
 * Strategies:
 *  0. Local filesystem path: used directly (no download).
 *  1. Direct media URL (https://.../file.mp4, .webm, .mov, ...): stream to disk
 *     with ffmpeg (bounded memory — never loaded into RAM).
 *  2. Platform URL (YouTube, etc.): delegate to yt-dlp to fetch the best
 *     progressive MP4. yt-dlp must be installed (see README).
 *
 * In all cases the result is a local path; large files are streamed to a temp
 * file, so a 5 GB input never sits in memory.
 */
import { extname, join } from "node:path";
import { stat } from "node:fs/promises";
import { runOrThrow, hasBinary } from "../util/exec.ts";
import type { Progress } from "../util/progress.ts";

const DIRECT_MEDIA_EXT = new Set([".mp4", ".webm", ".mov", ".mkv", ".m4v", ".avi", ".flv", ".ts", ".mp3", ".m4a", ".wav", ".aac", ".ogg"]);

export interface IngestResult {
  path: string;
  strategy: "direct" | "ytdlp";
}

/** True if the input is an existing local file (not a URL). */
async function isLocalFile(input: string): Promise<boolean> {
  if (/^https?:\/\//i.test(input)) return false;
  try {
    const s = await stat(input);
    return s.isFile();
  } catch {
    return false;
  }
}

export function looksLikeDirectMedia(url: string): boolean {
  try {
    const u = new URL(url);
    const ext = extname(u.pathname).toLowerCase();
    return DIRECT_MEDIA_EXT.has(ext);
  } catch {
    return false;
  }
}

export async function ingest(
  url: string,
  bins: { ffmpeg: string; ytdlp: string },
  workDir: string,
  progress: Progress,
): Promise<IngestResult> {
  // Local filesystem path: use directly (no download).
  if (await isLocalFile(url)) {
    progress.set("ingest", 1, `Using local file ${url}`);
    return { path: url, strategy: "direct" };
  }

  if (looksLikeDirectMedia(url)) {
    progress.set("ingest", 0.1, `Streaming direct media ${url}`);
    const ext = extname(new URL(url).pathname) || ".mp4";
    const out = join(workDir, `input-${Date.now()}${ext}`);
    // ffmpeg reads the remote URL and writes to disk; -y overwrite, no RAM buffering.
    await runOrThrow(bins.ffmpeg, {
      args: ["-y", "-hide_banner", "-loglevel", "error", "-i", url, "-c", "copy", out],
      timeoutMs: 10 * 60_000,
    });
    progress.set("ingest", 1, `Downloaded to ${out}`);
    return { path: out, strategy: "direct" };
  }

  // Platform URL → yt-dlp.
  if (!(await hasBinary(bins.ytdlp))) {
    throw new Error(
      `Platform URL detected but "${bins.ytdlp}" is not installed. ` +
        `Install yt-dlp (pip install -U yt-dlp) or pass a direct media URL.`,
    );
  }
  progress.set("ingest", 0.1, `Fetching via ${bins.ytdlp}: ${url}`);
  const outTemplate = join(workDir, "input-%(id)s.%(ext)s");
  const res = await runOrThrow(bins.ytdlp, {
    args: [
      "-f", "bv*[height<=1080]+ba/b[height<=1080]/b",
      "--merge-output-format", "mp4",
      "-o", outTemplate,
      "--no-playlist",
      "--print", "after_move:filepath",
      url,
    ],
    timeoutMs: 30 * 60_000,
    onStderr: (s) => progress.set("ingest", 0.5, s.trim().split("\n").pop() ?? "downloading"),
  });
  const path = res.stdout.trim().split("\n").pop()?.trim();
  if (!path) throw new Error("yt-dlp did not report an output filepath.");
  progress.set("ingest", 1, `Downloaded to ${path}`);
  return { path, strategy: "ytdlp" };
}