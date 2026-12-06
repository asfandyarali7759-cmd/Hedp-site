import { test } from "node:test";
import assert from "node:assert/strict";
import { withRetry, isTransient, RetryError } from "../src/util/retry.ts";
import { renderSystemPrompt, buildUserPrompt } from "../src/scoring/prompt.ts";
import { toSrt } from "../src/media/render.ts";

test("withRetry retries then succeeds", async () => {
  let calls = 0;
  const v = await withRetry(async (attempt) => {
    calls++;
    if (attempt < 2) throw new Error("429 rate limit");
    return "ok";
  }, { retries: 3, baseDelayMs: 1, maxDelayMs: 2 });
  assert.equal(v, "ok");
  assert.equal(calls, 3);
});

test("withRetry gives up after retries", async () => {
  await assert.rejects(
    () => withRetry(async () => { throw new Error("timeout"); }, { retries: 1, baseDelayMs: 1 }),
    RetryError,
  );
});

test("isTransient classifies errors", () => {
  assert.equal(isTransient(new Error("HTTP 429 Too Many Requests")), true);
  assert.equal(isTransient(new Error("socket hang up")), true);
  assert.equal(isTransient(new Error("HTTP 400 bad request")), false);
});

test("prompt substitutes numbers and enforces bounds text", () => {
  const sys = renderSystemPrompt({ min: 20, max: 90, target: 45 });
  assert.ok(sys.includes("between 20 and 90 seconds"));
  const user = buildUserPrompt({
    clipTarget: 45, clipMin: 20, clipMax: 90,
    windowStart: 0, windowEnd: 120, videoDuration: 3600,
    windowText: "[00:00] hello",
  });
  assert.ok(user.includes("MUST satisfy windowStart"));
  assert.ok(user.includes("Video duration=3600.00s"));
});

test("toSrt formats cues with comma millis", () => {
  const srt = toSrt([{ start: 0, end: 1.5, text: "hi" }]);
  assert.ok(srt.includes("00:00:00,000 --> 00:00:01,500"));
  assert.ok(srt.includes("hi"));
});