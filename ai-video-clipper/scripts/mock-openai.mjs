// Minimal mock of the OpenAI API used by the pipeline's non-heuristic path.
// Serves POST /audio/transcriptions (verbose_json) and /chat/completions (JSON).
import { createServer } from "node:http";

const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    if (req.url.endsWith("/audio/transcriptions")) {
      // One 30s demo video → segments spanning 0..30.
      res.end(JSON.stringify({
        language: "en",
        segments: [
          { start: 0, end: 6, text: "Welcome back to the show." },
          { start: 6, end: 14, text: "Most people think success is about working harder, but that is completely wrong." },
          { start: 14, end: 22, text: "The real secret is leverage, and nobody wants to tell you this." },
          { start: 22, end: 30, text: "Here is the one thing that changed my life forever." },
        ],
      }));
      return;
    }
    if (req.url.endsWith("/chat/completions")) {
      // Return two valid candidates inside [0,30], length 12 (within 6..20).
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              clips: [
                { start_time: 2, end_time: 14, title: "Success is not about hard work", hook: "Most people think success is about working harder, but that is completely wrong.", summary: "A contrarian take on success.", reason: "Bold contrarian hook with a clear payoff.", signals: { hookStrength: 88, emotionalPeak: 70, contrarian: 90, punchline: 60, takeaway: 75, narrativeTension: 65 } },
                { start_time: 16, end_time: 28, title: "The leverage secret", hook: "The real secret is leverage, and nobody wants to tell you this.", summary: "Leverage explained.", reason: "Open loop plus a promise of insider knowledge.", signals: { hookStrength: 82, emotionalPeak: 60, contrarian: 70, punchline: 55, takeaway: 80, narrativeTension: 70 } },
                { start_time: 100, end_time: 112, title: "Out of bounds", hook: "x", summary: "x", reason: "x", signals: { hookStrength: 1, emotionalPeak: 1, contrarian: 1, punchline: 1, takeaway: 1, narrativeTension: 1 } },
              ],
            }),
          },
        }],
      }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found" }));
  });
});

const port = Number(process.env.MOCK_PORT ?? 8931);
server.listen(port, () => console.log(`mock openai on http://127.0.0.1:${port}/v1`));