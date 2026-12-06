/**
 * Reduce stage: global ranking + deduplication.
 *
 * Candidates from all windows are pooled, sorted by viral score, then filtered
 * with 1D non-max suppression: a lower-scoring candidate is dropped if it
 * overlaps an already-kept candidate by more than `dedupOverlap` (intersection
 * over the smaller interval). Finally the top-N are returned.
 */
import { overlapRatio, type Bounds } from "../util/time.ts";
import type { ClipCandidate } from "../types.ts";

export interface RankOptions {
  clipCount: number;
  dedupOverlap: number;
  bounds: Bounds;
}

export function rankAndDedup(candidates: ClipCandidate[], opts: RankOptions): ClipCandidate[] {
  // Final safety: re-validate bounds here too (map output is untrusted).
  const valid = candidates.filter(
    (c) => c.end > c.start && c.start >= 0 && c.end <= opts.bounds.duration + 0.001,
  );

  valid.sort((a, b) => b.viralScore - a.viralScore || a.start - b.start);

  const kept: ClipCandidate[] = [];
  for (const cand of valid) {
    const dup = kept.some((k) => overlapRatio(k, cand) > opts.dedupOverlap);
    if (!dup) kept.push(cand);
    if (kept.length >= opts.clipCount) break;
  }
  return kept;
}