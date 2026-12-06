// End-to-end test of the LLM path against the local mock OpenAI server.
import { generateDemoVideo } from "../src/media/demo.ts";
import { runPipeline } from "../src/pipeline/clipper.ts";
import { buildConfig } from "../src/config.ts";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "aivc-llm-"));
const video = await generateDemoVideo(dir);
const config = buildConfig({
  heuristicOnly: false,
  clipCount: 5,
  clipLength: { target: 12, min: 6, max: 20 },
  outDir: join(dir, "out"),
  llm: { baseUrl: "http://127.0.0.1:8931/v1", apiKey: "test", model: "mock" },
  transcribe: { backend: "openai", model: "whisper-1" },
});
const result = await runPipeline({ url: video, config });
console.log("clips:", result.clips.length, "raw:", result.stats.rawCandidates, "afterDedup:", result.stats.afterDedup);
for (const c of result.clips) console.log(`  #${c.index} [${c.viralScore}] ${c.title}`);
if (result.clips.length !== 2) {
  console.error("FAIL: expected 2 valid clips (3rd is out of bounds)");
  process.exit(1);
}
console.log("LLM-path E2E OK");