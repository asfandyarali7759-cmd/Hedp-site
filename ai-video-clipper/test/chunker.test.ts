import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWindows } from "../src/transcript/chunker.ts";
import type { Transcript } from "../src/types.ts";

function makeTranscript(n: number, segLen = 5): Transcript {
  const segments = Array.from({ length: n }, (_, id) => ({
    id,
    start: id * segLen,
    end: id * segLen + segLen,
    text: `segment ${id}`,
  }));
  return { segments, language: "en", text: segments.map((s) => s.text).join(" ") };
}

test("buildWindows covers the whole timeline", () => {
  const t = makeTranscript(120, 5); // 600s
  const wins = buildWindows(t, { windowSeconds: 120, overlapSeconds: 20 });
  assert.ok(wins.length > 1);
  // Last window reaches the end.
  assert.equal(wins.at(-1)!.end, 600);
  // First window starts at 0.
  assert.equal(wins[0]!.start, 0);
});

test("windows overlap by configured amount", () => {
  const t = makeTranscript(120, 5);
  const wins = buildWindows(t, { windowSeconds: 120, overlapSeconds: 20 });
  const step = wins[1]!.start - wins[0]!.start;
  assert.equal(step, 100); // 120 - 20
});

test("each segment appears in at least one window body", () => {
  const t = makeTranscript(60, 5);
  const wins = buildWindows(t, { windowSeconds: 90, overlapSeconds: 15 });
  const seen = new Set<number>();
  for (const w of wins) for (const s of w.body) seen.add(s.id);
  assert.equal(seen.size, 60);
});

test("empty transcript yields no windows", () => {
  assert.equal(buildWindows({ segments: [], language: null, text: "" }, { windowSeconds: 120, overlapSeconds: 20 }).length, 0);
});