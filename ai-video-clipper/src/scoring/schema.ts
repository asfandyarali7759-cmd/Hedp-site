/**
 * Strict schemas for LLM clip candidates + validation against media bounds.
 * The LLM is instructed to return JSON matching RawCandidateSchema; we parse
 * with zod and then enforce hard timestamp rules (in-bounds, min/max length).
 */
import { z } from "zod";
import { validateTimestamps, type Bounds } from "../util/time.ts";
import type { ClipCandidate, ScoreSignals } from "../types.ts";

/** Sub-scores the model fills (0..100). */
export const SignalsSchema = z.object({
  hookStrength: z.number().min(0).max(100),
  emotionalPeak: z.number().min(0).max(100),
  contrarian: z.number().min(0).max(100),
  punchline: z.number().min(0).max(100),
  takeaway: z.number().min(0).max(100),
  narrativeTension: z.number().min(0).max(100),
});

/** Exactly what the LLM must emit per candidate. Times are seconds (floats). */
export const RawCandidateSchema = z.object({
  start_time: z.number().finite().nonnegative(),
  end_time: z.number().finite().nonnegative(),
  title: z.string().min(1).max(120),
  hook: z.string().min(1).max(200),
  summary: z.string().min(1).max(600),
  reason: z.string().min(1).max(400),
  signals: SignalsSchema,
});

export const RawCandidatesSchema = z.object({ clips: z.array(RawCandidateSchema) });
export type RawCandidate = z.infer<typeof RawCandidateSchema>;

/** Composite virality score from weighted sub-signals (tuned for retention). */
export function compositeScore(s: ScoreSignals): number {
  const w: Record<keyof ScoreSignals, number> = {
    hookStrength: 0.24,
    emotionalPeak: 0.18,
    contrarian: 0.16,
    punchline: 0.14,
    takeaway: 0.12,
    narrativeTension: 0.10,
    energy: 0.06,
  };
  let sum = 0;
  let wsum = 0;
  for (const k of Object.keys(w) as Array<keyof ScoreSignals>) {
    sum += (s[k] ?? 0) * w[k]!;
    wsum += w[k]!;
  }
  return Math.round((sum / wsum) * 10) / 10;
}

export interface ParseResult {
  candidates: ClipCandidate[];
  rejected: Array<{ reason: string; raw: RawCandidate }>;
}

/**
 * Parse + validate raw model output. Enforces bounds, min/max length, and
 * drops invalid candidates (recording why). Never throws on a single bad row.
 */
export function parseCandidates(raw: unknown, bounds: Bounds, source: "llm" | "heuristic" = "llm"): ParseResult {
  const parsed = RawCandidatesSchema.safeParse(raw);
  const candidates: ClipCandidate[] = [];
  const rejected: ParseResult["rejected"] = [];
  if (!parsed.success) {
    return { candidates, rejected: [{ reason: `schema: ${parsed.error.message}`, raw: {} as RawCandidate }] };
  }
  for (const rc of parsed.data.clips) {
    const v = validateTimestamps(rc.start_time, rc.end_time, bounds);
    if (!v.ok) {
      rejected.push({ reason: v.errors.join("; "), raw: rc });
      continue;
    }
    const signals: ScoreSignals = { ...rc.signals, energy: (rc.signals as { energy?: number }).energy ?? 0 };
    candidates.push({
      start: v.start,
      end: v.end,
      duration: Math.round(v.duration * 1000) / 1000,
      title: rc.title,
      hook: rc.hook,
      summary: rc.summary,
      reason: rc.reason,
      viralScore: compositeScore(signals),
      signals,
      source,
    });
  }
  return { candidates, rejected };
}