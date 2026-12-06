/**
 * Media probing via ffprobe. Duration/codec detection is the first gate:
 * nothing downstream assumes a duration; everything derives from this.
 */
import { runOrThrow } from "../util/exec.ts";
import type { MediaInfo, Seconds } from "../types.ts";

interface FfprobeStream {
  codec_type: string;
  codec_name?: string;
  width?: number;
  height?: number;
}
interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; size?: string };
}

export async function probeMedia(ffprobe: string, path: string, sourceUrl?: string): Promise<MediaInfo> {
  const res = await runOrThrow(ffprobe, {
    args: [
      "-v", "error",
      "-print_format", "json",
      "-show_format",
      "-show_streams",
      path,
    ],
    timeoutMs: 120_000,
  });

  let parsed: FfprobeOutput;
  try {
    parsed = JSON.parse(res.stdout) as FfprobeOutput;
  } catch {
    throw new Error(`ffprobe returned non-JSON for ${path}. File may be corrupt or not media.`);
  }

  const streams = parsed.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");

  const durationRaw = parsed.format?.duration;
  const duration = durationRaw ? Number(durationRaw) : NaN;
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Could not determine a valid duration for ${path}.`);
  }
  if (!video && !audio) {
    throw new Error(`No video or audio streams found in ${path}.`);
  }

  let sizeBytes = parsed.format?.size ? Number(parsed.format.size) : 0;
  if (!Number.isFinite(sizeBytes)) sizeBytes = 0;

  return {
    path,
    duration: round3(duration),
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    hasVideo: Boolean(video),
    hasAudio: Boolean(audio),
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    sizeBytes,
    sourceUrl,
  };
}

function round3(n: Seconds): Seconds {
  return Math.round(n * 1000) / 1000;
}