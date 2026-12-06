/**
 * Heuristic scorer (no LLM). Produces candidates purely from the audio energy
 * envelope + transcript heuristics. Used as:
 *  - a fallback when heuristicOnly is set, and
 *  - an energy signal that augments LLM candidates.
 *
 * It is intentionally simple and deterministic so it is testable offline.
 */
import type { ClipCandidate, Transcript, Seconds, ScoreSignals } from "../types.ts";
import type { EnergyPoint } from "../media/audio.ts";
import { energyInRange } from "../media/audio.ts";
import { compositeScore } from "./schema.ts";
import type { Bounds } from "../util/time.ts";

const HOOK_CUES = /\b(secret|nobody|nobody tells you|wrong|truth|contrarian|actually|mistake|stop|never|always|imagine|what if|here'?s why|the real)\b/i;
const PUNCH_CUES = /\b(punchline|basically|literally|boom|period|mic drop|that'?s the)\b/i;

export function heuristicCandidates(
  transcript: Transcript,
  energy: EnergyPoint[],
  bounds: Bounds,
  clipCount: number,
): ClipCandidate[] {
  const segs = transcript.segments;
  const out: ClipCandidate[] = [];
  const targetLen = Math.min(bounds.maxClip, Math.max(bounds.minClip, (bounds.minClip + bounds.maxClip) / 2));

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]!;
    const start = seg.start;
    const end = Math.min(bounds.duration, start + targetLen);
    if (end - start < bounds.minClip) continue;

    const text = segs.filter((s) => s.start >= start && s.end <= end).map((s) => s.text).join(" ");
    const energyDb = energyInRange(energy, start, end);
    // Map -70..0 dB → 0..100.
    const energyScore = clamp(((energyDb + 70) / 70) * 100, 0, 100);
    const hook = HOOK_CUES.test(text) ? 70 : 30;
    const punch = PUNCH_CUES.test(text) ? 65 : 25;

    const signals: ScoreSignals = {
      hookStrength: hook,
      emotionalPeak: Math.round(energyScore),
      contrarian: HOOK_CUES.test(text) ? 60 : 20,
      punchline: punch,
      takeaway: /\b(so|therefore|means|lesson|key|first|then|finally)\b/i.test(text) ? 55 : 25,
      narrativeTension: 40,
      energy: Math.round(energyScore),
    };
    out.push({
      start: round3(start),
      end: round3(end),
      duration: round3(end - start),
      title: makeTitle(text),
      hook: firstSentence(text),
      summary: truncate(text, 240),
      reason: `Energy ${energyDb.toFixed(1)} dB; hook cues=${hook}/100.`,
      viralScore: compositeScore(signals),
      signals,
      source: "heuristic",
    });
  }
  out.sort((a, b) => b.viralScore - a.viralScore);
  return out.slice(0, clipCount);
}

function makeTitle(text: string): string {
  return truncate(firstSentence(text), 80) || "Untitled clip";
}
function firstSentence(text: string): string {
  return (text.split(/(?<=[.!?])\s/)[0] ?? text).trim();
}
function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…";
}
function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(n, lo), hi);
}
function round3(n: Seconds): number {
  return Math.round(n * 1000) / 1000;
}