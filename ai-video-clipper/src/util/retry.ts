/**
 * Retry with exponential backoff + full jitter.
 * Used for transient LLM / HTTP / ffmpeg failures.
 */

export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Return true to retry on a given error. */
  shouldRetry?: (err: unknown, attempt: number) => boolean;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
  signal?: AbortSignal;
}

export class RetryError extends Error {
  constructor(
    message: string,
    override readonly cause: unknown,
    readonly attempts: number,
  ) {
    super(message);
    this.name = "RetryError";
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 3;
  const base = opts.baseDelayMs ?? 500;
  const max = opts.maxDelayMs ?? 15_000;
  const shouldRetry = opts.shouldRetry ?? (() => true);

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (attempt === retries || !shouldRetry(err, attempt)) break;
      // Full jitter: random between 0 and capped exponential.
      const exp = Math.min(max, base * 2 ** attempt);
      const delay = Math.floor(Math.random() * exp);
      opts.onRetry?.(err, attempt, delay);
      await sleep(delay);
    }
  }
  throw new RetryError(`Failed after ${retries + 1} attempt(s)`, lastErr, retries + 1);
}

/** Heuristic: retry on network/HTTP 429/5xx and rate limits, not on 4xx client errors. */
export function isTransient(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message ?? err).toLowerCase();
  if (/abort/.test(msg)) return false;
  if (/429|rate.?limit|timeout|temporar|econnreset|etimedout|socket hang up|5\d\d|overloaded/.test(msg)) return true;
  return false;
}