/**
 * The EXACT prompt template used to score transcript windows.
 *
 * Design goals:
 *  - Force strict JSON (no prose) parseable by RawCandidatesSchema.
 *  - Give the model the clip-length profile and absolute window bounds so it
 *    cannot emit out-of-range timestamps.
 *  - Ask for the retention signals that actually drive short-form virality.
 */

export interface PromptContext {
  clipTarget: number;
  clipMin: number;
  clipMax: number;
  windowStart: number;
  windowEnd: number;
  videoDuration: number;
  windowText: string;
}

export const SYSTEM_PROMPT = `You are an expert short-form video editor and virality analyst.
You receive a time-stamped transcript slice of a long-form video and must find self-contained moments that would perform well as vertical short clips (YouTube Shorts, TikTok, Instagram Reels).

A great clip is a COMPLETE, self-contained moment with a strong hook in the first 2 seconds and a satisfying payoff. Prioritize:
- strong hooks / open loops,
- emotional peaks (laughter, awe, anger, empathy),
- contrarian or bold / surprising statements,
- punchlines and quotable one-liners,
- clear, actionable takeaways,
- high narrative tension that resolves within the clip.

Rules:
- Only use timestamps that fall INSIDE the provided window bounds.
- Clip length MUST be between ${"${MIN}"} and ${"${MAX}"} seconds (target ${"${TARGET}"}s).
- Do NOT invent content. Ground every clip in the transcript text.
- Return ONLY minified JSON, no markdown, no commentary.
- Output schema: {"clips":[{"start_time":<number seconds>,"end_time":<number seconds>,"title":<string>,"hook":<string>,"summary":<string>,"reason":<string>,"signals":{"hookStrength":0-100,"emotionalPeak":0-100,"contrarian":0-100,"punchline":0-100,"takeaway":0-100,"narrativeTension":0-100}}]}
- "hook" is the exact spoken line that grabs attention. "reason" explains the virality in one sentence.`;

export function buildUserPrompt(ctx: PromptContext): string {
  return `CLIP LENGTH: target ${ctx.clipTarget}s, min ${ctx.clipMin}s, max ${ctx.clipMax}s.
WINDOW BOUNDS: start=${ctx.windowStart.toFixed(2)}s, end=${ctx.windowEnd.toFixed(2)}s (absolute). Video duration=${ctx.videoDuration.toFixed(2)}s.
All start_time/end_time MUST satisfy windowStart <= start_time < end_time <= windowEnd and (end_time - start_time) within [${ctx.clipMin}, ${ctx.clipMax}].

TRANSCRIPT:
${ctx.windowText}

Return {"clips":[...]} now.`;
}

/** Render the system prompt with concrete numbers substituted. */
export function renderSystemPrompt(p: { min: number; max: number; target: number }): string {
  return SYSTEM_PROMPT.replace("${MIN}", String(p.min))
    .replace("${MAX}", String(p.max))
    .replace("${TARGET}", String(p.target));
}