#!/usr/bin/env node
/**
 * aivc — AI Video Clipper CLI.
 *
 * Usage:
 *   aivc clip "<video-url>" [options]
 *   aivc demo
 *
 * Options:
 *   --count N           number of clips to produce (default 5)
 *   --target SEC        target clip length seconds (default 45)
 *   --min SEC           min clip length (default 20)
 *   --max SEC           max clip length (default 90)
 *   --no-vertical       skip 9:16 vertical variants
 *   --subtitles         burn subtitles
 *   --copy              fast stream-copy cutting (keyframe aligned)
 *   --heuristic         heuristic-only scoring (no LLM)
 *   --out DIR           output directory (default ./out)
 *   --json              print manifest path as JSON on success
 */
import { runPipeline } from "./pipeline/clipper.ts";
import { buildConfig, type AppConfig } from "./config.ts";
import type { ProgressEvent } from "./util/progress.ts";

interface Args {
  cmd: string;
  url?: string;
  opts: {
    count?: number;
    target?: number;
    min?: number;
    max?: number;
    vertical?: boolean;
    subtitles?: boolean;
    copy?: boolean;
    heuristic?: boolean;
    out?: string;
    json?: boolean;
  };
}

function parseArgs(argv: string[]): Args {
  const [cmd, ...rest] = argv;
  const opts: Args["opts"] = {};
  let url: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    const next = () => rest[++i];
    switch (a) {
      case "--count": opts.count = Number(next()); break;
      case "--target": opts.target = Number(next()); break;
      case "--min": opts.min = Number(next()); break;
      case "--max": opts.max = Number(next()); break;
      case "--no-vertical": opts.vertical = false; break;
      case "--subtitles": opts.subtitles = true; break;
      case "--copy": opts.copy = true; break;
      case "--heuristic": opts.heuristic = true; break;
      case "--out": opts.out = next(); break;
      case "--json": opts.json = true; break;
      default:
        if (!a.startsWith("--") && !url) url = a;
    }
  }
  return { cmd: cmd ?? "help", url, opts };
}

function configFromArgs(o: Args["opts"]): AppConfig {
  return buildConfig({
    clipCount: o.count,
    clipLength: {
      target: o.target,
      min: o.min,
      max: o.max,
    },
    render: {
      vertical: o.vertical,
      burnSubtitles: o.subtitles,
      mode: o.copy ? "copy" : "reencode",
    },
    heuristicOnly: o.heuristic,
    outDir: o.out,
    transcribe: o.heuristic ? { backend: "mock" } : undefined,
  } as Partial<AppConfig>);
}

function printProgress(e: ProgressEvent): void {
  const bar = "█".repeat(Math.round(e.overall / 5)).padEnd(20, "░");
  process.stderr.write(`\r[${bar}] ${e.overall.toFixed(0).padStart(3)}% ${e.phase}: ${e.message}\n`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.cmd === "demo") {
    await runDemo();
    return;
  }
  if (args.cmd !== "clip" || !args.url) {
    console.log("Usage: aivc clip \"<video-url>\" [--count N] [--target SEC] [--heuristic] [--out DIR]");
    console.log("       aivc demo   # run offline with a synthetic clip");
    process.exit(args.cmd === "help" ? 0 : 1);
  }

  const config = configFromArgs(args.opts);
  const result = await runPipeline({ url: args.url, config, onProgress: printProgress });
  if (args.opts.json) {
    console.log(JSON.stringify({ manifest: result.manifest, clips: result.clips.length }));
  } else {
    console.log(`\nDone. ${result.clips.length} clips in ${config.outDir}`);
    for (const c of result.clips) {
      console.log(`  #${c.index} [${c.viralScore}] ${c.title}  (${c.start.toFixed(1)}s–${c.end.toFixed(1)}s)`);
    }
    console.log(`Manifest: ${result.manifest}`);
  }
}

async function runDemo(): Promise<void> {
  const { generateDemoVideo } = await import("./media/demo.ts");
  const { join } = await import("node:path");
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(join(tmpdir(), "aivc-demo-"));
  const video = await generateDemoVideo(dir);
  const config = buildConfig({
    heuristicOnly: true,
    clipCount: 3,
    clipLength: { target: 12, min: 6, max: 20 },
    outDir: join(dir, "out"),
    transcribe: { backend: "mock" },
  });
  const result = await runPipeline({ url: video, config, onProgress: printProgress });
  console.log(`\nDemo complete. ${result.clips.length} clips → ${config.outDir}`);
  console.log(`Manifest: ${result.manifest}`);
}

main().catch((err) => {
  console.error("\nError:", err instanceof Error ? err.message : err);
  process.exit(1);
});