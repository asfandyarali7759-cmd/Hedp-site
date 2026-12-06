/**
 * LLM client for the map stage. Calls an OpenAI-compatible chat completions
 * endpoint with JSON output, retries transient failures, and parses strictly.
 */
import { withRetry, isTransient } from "../util/retry.ts";
import type { LLMConfig } from "../config.ts";
import type { Bounds } from "../util/time.ts";
import { parseCandidates, type ParseResult } from "./schema.ts";
import { buildUserPrompt, renderSystemPrompt, type PromptContext } from "./prompt.ts";

export async function scoreWindow(
  llm: LLMConfig,
  ctx: PromptContext,
  bounds: Bounds,
): Promise<ParseResult> {
  if (!llm.apiKey) throw new Error("No LLM API key set (AIVC_LLM_API_KEY / OPENAI_API_KEY).");
  const system = renderSystemPrompt({ min: bounds.minClip, max: bounds.maxClip, target: ctx.clipTarget });
  const user = buildUserPrompt(ctx);

  const raw = await withRetry(
    async () => {
      const res = await fetch(`${llm.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${llm.apiKey}`,
        },
        body: JSON.stringify({
          model: llm.model,
          temperature: llm.temperature,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
      });
      if (!res.ok) {
        const body = (await res.text()).slice(0, 400);
        throw new Error(`LLM ${res.status}: ${body}`);
      }
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const content = json.choices?.[0]?.message?.content ?? "";
      try {
        return JSON.parse(content) as unknown;
      } catch {
        throw new Error(`LLM returned non-JSON: ${content.slice(0, 200)}`);
      }
    },
    { retries: llm.maxRetries, shouldRetry: isTransient },
  );

  return parseCandidates(raw, bounds, "llm");
}