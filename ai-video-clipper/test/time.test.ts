import { test } from "node:test";
import assert from "node:assert/strict";
import {
  secondsToTimestamp,
  timestampToSeconds,
  validateTimestamps,
  overlapRatio,
} from "../src/util/time.ts";

test("secondsToTimestamp formats HH:MM:SS.mmm", () => {
  assert.equal(secondsToTimestamp(0), "00:00:00.000");
  assert.equal(secondsToTimestamp(3725.25), "01:02:05.250");
  assert.equal(secondsToTimestamp(90), "00:01:30.000");
});

test("timestampToSeconds parses multiple formats", () => {
  assert.equal(timestampToSeconds("01:02:05.250"), 3725.25);
  assert.equal(timestampToSeconds("02:05"), 125);
  assert.equal(timestampToSeconds("42.5"), 42.5);
  assert.equal(timestampToSeconds(42.5), 42.5);
});

test("round-trip timestamp", () => {
  for (const s of [0, 1.5, 61.25, 3725.25, 14400]) {
    assert.equal(timestampToSeconds(secondsToTimestamp(s)), Math.round(s * 1000) / 1000);
  }
});

test("validateTimestamps accepts a valid clip", () => {
  const r = validateTimestamps(10, 55, { duration: 3600, minClip: 20, maxClip: 90 });
  assert.equal(r.ok, true);
  assert.equal(r.duration, 45);
});

test("validateTimestamps rejects too-short and too-long", () => {
  assert.equal(validateTimestamps(10, 15, { duration: 3600, minClip: 20, maxClip: 90 }).ok, false);
  assert.equal(validateTimestamps(10, 200, { duration: 3600, minClip: 20, maxClip: 90 }).ok, false);
});

test("validateTimestamps clamps out-of-bounds end", () => {
  const r = validateTimestamps(3590, 3700, { duration: 3600, minClip: 5, maxClip: 90 });
  assert.equal(r.end, 3600);
});

test("validateTimestamps swaps reversed start/end", () => {
  const r = validateTimestamps(55, 10, { duration: 3600, minClip: 20, maxClip: 90 });
  assert.equal(r.start, 10);
  assert.equal(r.end, 55);
  assert.ok(r.errors.length > 0); // records that a swap happened
});

test("overlapRatio computes intersection over smaller", () => {
  const a = { start: 0, end: 10 };
  assert.equal(overlapRatio(a, { start: 5, end: 15 }), 0.5);
  assert.equal(overlapRatio(a, { start: 20, end: 30 }), 0);
  assert.equal(overlapRatio(a, { start: 0, end: 10 }), 1);
});