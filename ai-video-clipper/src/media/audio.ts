/**
 * Audio extraction & energy analysis.
 *
 * Extraction streams to a 16 kHz mono WAV on disk (bounded memory) — the
 * transcriber reads it in chunks. Energy analysis uses ffmpeg's ebur128 /
 * astats filters to produce a coarse loudness envelope used by the heuristic
 * scorer (and to detect silent / music-only stretches).
 */
import { join } from "node:path";
import { runOrThrow } from "../util/exec.ts";

/** Extract mono 16 kHz PCM WAV. Output size ≈ duration * 32 KB/s (~115 MB/h). */
export async function extractAudio(
  ffmpeg: string,
  input: string,
  workDir: string,
  timeoutMs = 30 * 60_000,
): Promise<string> {
  const out = join(workDir, `audio-${Date.now()}.wav`);
  await runOrThrow(ffmpeg, {
    args: [
      "-y", "-hide_banner", "-loglevel", "error",
      "-i", input,
      "-vn", "-ac", "1", "-ar", "16000",
      "-c:a", "pcm_s16le",
      out,
    ],
    timeoutMs,
  });
  return out;
}

export interface EnergyPoint {
  t: number; // seconds
  /** Loudness in LUFS-ish (from ebur128 momentary), or RMS dB. */
  value: number;
}

/**
 * Compute a loudness envelope by sampling ebur128 momentary loudness.
 * We run ffmpeg once over the whole file and parse the per-frame log lines;
 * memory stays bounded because we only keep one value per ~0.5s bucket.
 */
export async function analyzeEnergy(
  ffmpeg: string,
  input: string,
  bucketSeconds = 0.5,
): Promise<EnergyPoint[]> {
  const points: EnergyPoint[] = [];
  let lastLoggedT = -1;
  await runOrThrow(ffmpeg, {
    args: [
      "-hide_banner", "-nostats",
      "-i", input,
      "-af", "ebur128=metadata=1,ametadata=print:file=-",
      "-f", "null", "-",
    ],
    timeoutMs: 30 * 60_000,
    maxBuffer: 64 * 1024 * 1024,
    onStderr: () => {},
  }).then((r) => {
    // ametadata=print writes to stdout (file=-). Parse "lavfi.r128.M=..." lines.
    for (const line of r.stdout.split("\n")) {
      const m = /pts_time:([\d.]+)/.exec(line);
      if (m) lastLoggedT = Number(m[1]);
      const v = /lavfi\.r128\.M=(-?[\d.]+|-inf)/.exec(line);
      if (v && lastLoggedT >= 0) {
        const val = v[1] === "-inf" ? -70 : Number(v[1]);
        if (lastLoggedT - (points.at(-1)?.t ?? -1) >= bucketSeconds) {
          points.push({ t: Math.round(lastLoggedT * 100) / 100, value: val });
        }
      }
    }
  });
  return points;
}

/** Average energy (dB) over [start,end] from an envelope; -70 dB ≈ silence. */
export function energyInRange(points: EnergyPoint[], start: number, end: number): number {
  const inRange = points.filter((p) => p.t >= start && p.t <= end);
  if (inRange.length === 0) return -70;
  return inRange.reduce((a, p) => a + p.value, 0) / inRange.length;
}