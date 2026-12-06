/**
 * Generate a short synthetic video (color + tone) for offline demos/tests.
 * Uses ffmpeg lavfi so no external assets are required.
 */
import { join } from "node:path";
import { runOrThrow } from "../util/exec.ts";

export async function generateDemoVideo(dir: string, seconds = 30): Promise<string> {
  const out = join(dir, "demo.mp4");
  await runOrThrow("ffmpeg", {
    args: [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", `testsrc=size=640x360:rate=25:duration=${seconds}`,
      "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`,
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
      "-c:a", "aac", "-shortest",
      out,
    ],
    timeoutMs: 60_000,
  });
  return out;
}