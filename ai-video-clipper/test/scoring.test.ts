import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCandidates, compositeScore } from "../src/scoring/schema.ts";
import { rankAndDedup } from "../src/scoring/rank.ts";
import type { ClipCandidate } from "../src/types.ts";

const bounds = { duration: 600, minClip: 20, maxClip: 90 };

function raw(start: number, end: number, title = "t") {
  return {
    start_time: start,
    end_time: end,
    title,
    hook: "hook line",
    summary: "summary",
    reason: "reason",
    signals: {
      hookStrength: 80,
      emotionalPeak: 60,
      contrarian: 50,
      punchline: 40,
      takeaway: 70,
      narrativeTension: 55,
    },
  };
}

test("parseCandidates accepts valid and rejects invalid", () => {
  const res = parseCandidates(
    { clips: [raw(10, 55), raw(10, 15), raw(590, 700)] },
    bounds,
  );
  assert.equal(res.candidates.length, 1); // only the first is valid
  assert.equal(res.rejected.length, 2); // too short + out of bounds
});

test("parseCandidates rejects malformed schema", () => {
  const res = parseCandidates({ clips: [{ start_time: "x" }] }, bounds);
  assert.equal(res.candidates.length, 0);
  assert.ok(res.rejected.length >= 1);
});

test("compositeScore is bounded 0..100", () => {
  const s = compositeScore({
    hookStrength: 100, emotionalPeak: 100, contrarian: 100,
    punchline: 100, takeaway: 100, narrativeTension: 100, energy: 100,
  });
  assert.ok(s <= 100 && s >= 0);
});

function cand(start: number, end: number, score: number): ClipCandidate {
  return {
    start, end, duration: end - start, title: "x", hook: "h", summary: "s",
    reason: "r", viralScore: score, source: "llm",
    signals: { hookStrength: 0, emotionalPeak: 0, contrarian: 0, punchline: 0, takeaway: 0, narrativeTension: 0, energy: 0 },
  };
}

test("rankAndDedup sorts by score and drops overlaps", () => {
  const cands = [
    cand(0, 45, 50),
    cand(5, 50, 90), // overlaps #1 heavily, higher score → kept, #1 dropped
    cand(200, 245, 70),
    cand(1000, 1045, 99), // out of bounds → filtered
  ];
  const out = rankAndDedup(cands, { clipCount: 5, dedupOverlap: 0.5, bounds });
  assert.equal(out.length, 2);
  assert.equal(out[0]!.start, 5); // highest score first
  assert.equal(out[1]!.start, 200);
});

test("rankAndDedup respects clipCount", () => {
  const cands = [cand(0, 45, 90), cand(100, 145, 80), cand(200, 245, 70)];
  const out = rankAndDedup(cands, { clipCount: 2, dedupOverlap: 0.5, bounds });
  assert.equal(out.length, 2);
});