/**
 * Thin process runner around child_process.spawn.
 * - Streams stdout/stderr (never buffers whole output in memory unless small).
 * - Enforces a hard timeout (cloud/agent friendly).
 * - Returns { code, stdout, stderr }.
 */
import { spawn } from "node:child_process";

export interface RunOptions {
  args: string[];
  /** Hard timeout in ms. */
  timeoutMs?: number;
  /** Cap on captured stdout/stderr bytes (default 8 MiB). */
  maxBuffer?: number;
  onStderr?: (chunk: string) => void;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly stderr: string,
  ) {
    super(message);
    this.name = "ProcessError";
  }
}

export function run(bin: string, opts: RunOptions): Promise<RunResult> {
  const maxBuffer = opts.maxBuffer ?? 8 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, opts.args, {
      env: opts.env ?? process.env,
      cwd: opts.cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let stdoutLen = 0;
    let stderrLen = 0;
    let settled = false;

    const timer = opts.timeoutMs
      ? setTimeout(() => {
          child.kill("SIGKILL");
          if (!settled) {
            settled = true;
            reject(new Error(`${bin} timed out after ${opts.timeoutMs}ms`));
          }
        }, opts.timeoutMs)
      : null;

    child.stdout.on("data", (d: Buffer) => {
      if (stdoutLen < maxBuffer) {
        stdout += d.toString("utf8");
        stdoutLen += d.length;
      }
    });
    child.stderr.on("data", (d: Buffer) => {
      const s = d.toString("utf8");
      if (stderrLen < maxBuffer) {
        stderr += s;
        stderrLen += d.length;
      }
      opts.onStderr?.(s);
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

/** Run and throw ProcessError on non-zero exit. */
export async function runOrThrow(bin: string, opts: RunOptions): Promise<RunResult> {
  const res = await run(bin, opts);
  if (res.code !== 0) {
    const tail = res.stderr.trim().split("\n").slice(-6).join("\n");
    throw new ProcessError(`${bin} exited ${res.code}: ${tail}`, res.code, res.stderr);
  }
  return res;
}

/** Check a binary is on PATH. */
export async function hasBinary(bin: string): Promise<boolean> {
  try {
    await runOrThrow("which", { args: [bin], timeoutMs: 5000 });
    return true;
  } catch {
    return false;
  }
}