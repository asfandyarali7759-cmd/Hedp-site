# AI Video Clipper (`aivc`)

Turn **any long-form video URL** (YouTube, a direct `.mp4`, a 4-hour podcast, a livestream)
into a ranked set of **high-retention vertical short clips** — with exact timestamps,
titles, hook scores, and ready-to-post video files.

```bash
# 1. Install deps (Node 20+), ffmpeg, and yt-dlp for platform URLs
npm install
#   ffmpeg  -> https://ffmpeg.org  (or: apt install ffmpeg / brew install ffmpeg)
#   yt-dlp  -> pip install -U yt-dlp   (only needed for YouTube etc.)

# 2. Set an LLM key (OpenAI-compatible). Optional: --heuristic runs with no key.
export AIVC_LLM_API_KEY=sk-...

# 3. Clip a video
npm run clip -- "https://youtube.com/watch?v=..." --count 5 --target 45

# Try it offline right now (synthetic video, no key, no network):
npm run demo
```

Output lands in `./out`: `clip-01.mp4`, `clip-01-vertical.mp4` (9:16), optional
`clip-01-subtitled.mp4`, and a `manifest.json` describing every clip.

---

## 1. System Architecture & Data Flow

```
 URL / local file
      │
      ▼
 ┌─────────┐   stream to disk (never in RAM)        ┌──────────────┐
 │ ingest  │ ───────────────────────────────────▶ │  local media │
 └─────────┘   yt-dlp (YouTube) / ffmpeg (direct)  └──────┬───────┘
                                                          ▼
 ┌─────────┐   duration, codecs, WxH  (source of truth) ┌──────────────┐
 │  probe  │ ◀──────────────────────────────────────── │   ffprobe    │
 └─────────┘                                            └──────┬───────┘
                                                          ▼
 ┌─────────┐   16 kHz mono WAV → disk (~115 MB/h)  ┌──────────────┐
 │  audio  │ ───────────────────────────────────▶ │   energy     │
 └─────────┘                                       │  envelope    │
      │                                            │ (ebur128)    │
      ▼                                            └──────┬───────┘
 ┌────────────┐  chunked ASR, absolute timestamps          │
 │ transcribe │ ─────────────────────────────────────────┤
 └────────────┘                                           │
      │                                                   │
      ▼                                                   ▼
 ┌─────────────────────── MAP (sliding windows, overlap) ────────────────┐
 │ window N → LLM scores transcript slice → JSON candidates (zod-checked) │
 │            (audio energy attached to each candidate)                   │
 └───────────────────────────────────────────────────────────────────────┘
      │
      ▼
 ┌───────────────────────── REDUCE (global) ─────────────────────────────┐
 │ pool all candidates → sort by viral_score → 1D non-max dedup → top-N  │
 └───────────────────────────────────────────────────────────────────────┘
      │
      ▼
 ┌───────────────────────── RENDER (ffmpeg) ─────────────────────────────┐
 │ frame-accurate cut → optional 9:16 blurred-pad → optional burn SRT     │
 └───────────────────────────────────────────────────────────────────────┘
      │
      ▼
 out/clip-01.mp4 (+ -vertical, -subtitled) + manifest.json
```

**Why this shape satisfies the hard requirements**

| Requirement | How it's met |
|---|---|
| Length-agnostic (2 min → 4 h+) | Nothing is hardcoded. `probe` produces `duration`; window count, clip bounds, and cut commands are all derived from it. |
| Multi-GB files, bounded RAM | Media is **streamed to disk** by ffmpeg/yt-dlp; audio is a temp WAV; the transcript is analyzed in windows. The full video is never loaded into memory. |
| Sliding-window / map-reduce | `transcript/chunker.ts` builds overlapping windows; each is scored independently (map), then pooled/ranked/deduped globally (reduce). Overlap prevents boundary loss. |
| Trending/viral detection | Multi-signal LLM scoring + audio-energy heuristic (see §2). |
| Structured output | `manifest.json` with `start/end/duration/title/hook/viral_score/reason` + strict timestamp validation (§3). |
| Resilience | Retries w/ jitter on transient API errors; per-window failure isolation; corrupt-file & missing-audio detection. |

**Module map**

```
src/
  cli.ts                  # arg parsing, demo
  config.ts               # all tunables (clip length, count, render, backends)
  types.ts                # domain types
  util/    time.ts retry.ts exec.ts progress.ts
  media/   ingest.ts probe.ts audio.ts render.ts demo.ts
  transcript/ transcribe.ts chunker.ts
  scoring/ schema.ts prompt.ts llm.ts heuristics.ts rank.ts
  pipeline/ clipper.ts    # orchestrator
```

---

## 2. Viral Clip Scoring Criteria

Each candidate gets six LLM-judged sub-signals (0–100) plus an audio **energy**
signal, combined into a weighted `viral_score` (0–100):

| Signal | Weight | What it measures |
|---|---|---|
| `hookStrength` | 0.24 | Does the first ~2 s open a loop / create curiosity? |
| `emotionalPeak` | 0.18 | Laughter, awe, anger, empathy, surprise. |
| `contrarian` | 0.16 | Bold / surprising / "nobody tells you" statements. |
| `punchline` | 0.14 | Quotable one-liner / payoff. |
| `takeaway` | 0.12 | Clear, actionable lesson. |
| `narrativeTension` | 0.10 | Tension that resolves within the clip. |
| `energy` | 0.06 | Audio loudness (from `ebur128`), rewards peaks. |

`viral_score = Σ(signal·weight) / Σ(weight)` (see `scoring/schema.ts:compositeScore`).

**A great clip is self-contained**: strong hook, a payoff, and no dependence on
unseen context. The prompt forbids inventing content and requires timestamps to
lie inside the window and within `[min,max]` length.

The **heuristic fallback** (`scoring/heuristics.ts`, used with `--heuristic` or
when no key is set) scores from energy + cue phrases (secret/wrong/truth/…,
punchline/basically/…) so the tool is useful with zero API cost.

---

## 3. Working Code — key pieces

**Accurate cut + vertical reframe** (`media/render.ts`):

```ts
// frame-accurate cut
ffmpeg -y -ss <start> -i <in> -t <dur> \
  -c:v libx264 -preset veryfast -crf 20 -c:a aac -b:a 160k -movflags +faststart out.mp4

// 9:16 blurred-background reframe (Shorts/Reels look)
ffmpeg -y -ss <start> -i <in> -t <dur> -filter_complex \
 "[0:v]split=2[bg][fg];\
  [bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:5[bgb];\
  [fg]scale=1080:1920:force_original_aspect_ratio=decrease[fgs];\
  [bgb][fgs]overlay=(W-w)/2:(H-h)/2[v]" \
 -map "[v]" -map "0:a?" -c:v libx264 -crf 20 -c:a aac out-vertical.mp4
```

**Strict timestamp validation** (`util/time.ts:validateTimestamps`) — enforces
ordering, in-bounds, and min/max length, normalizing to ms precision; invalid
candidates are dropped with a recorded reason (never crash the run).

**Configuration** (`config.ts`) — target length, min/max, clip count, dedup
threshold, render mode/resolution, backends — all overridable via flags or env.

---

## 4. LLM Prompt Template (exact)

System (`scoring/prompt.ts:SYSTEM_PROMPT`, numbers substituted):

```
You are an expert short-form video editor and virality analyst.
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
- Clip length MUST be between <MIN> and <MAX> seconds (target <TARGET>s).
- Do NOT invent content. Ground every clip in the transcript text.
- Return ONLY minified JSON, no markdown, no commentary.
- Output schema: {"clips":[{"start_time":<number seconds>,"end_time":<number seconds>,"title":<string>,"hook":<string>,"summary":<string>,"reason":<string>,"signals":{"hookStrength":0-100,"emotionalPeak":0-100,"contrarian":0-100,"punchline":0-100,"takeaway":0-100,"narrativeTension":0-100}}]}
- "hook" is the exact spoken line that grabs attention. "reason" explains the virality in one sentence.
```

User message (`buildUserPrompt`):

```
CLIP LENGTH: target <T>s, min <MIN>s, max <MAX>s.
WINDOW BOUNDS: start=<WS>s, end=<WE>s (absolute). Video duration=<DUR>s.
All start_time/end_time MUST satisfy windowStart <= start_time < end_time <= windowEnd and (end_time - start_time) within [MIN, MAX].

TRANSCRIPT:
<window text with [MM:SS] timestamps, plus a CONTEXT block that must not be scored>

Return {"clips":[...]} now.
```

The model is called with `response_format: { type: "json_object" }`; output is
parsed with a **zod schema** and re-validated against media bounds.

---

## 5. Edge Cases & Scaling Notes

- **5 GB+ files** — streamed to disk by ffmpeg/yt-dlp; never read into RAM.
  Use `--copy` cutting for speed (keyframe-aligned) or default re-encode for
  frame accuracy. Put `workDir` on a disk with enough free space (≈ input size
  + ~115 MB/h of audio).
- **Multi-hour videos** — transcript is chunked into overlapping windows
  (`llm.mapWindowSeconds`, default 600 s, 60 s overlap). ASR is chunked to
  ≤25 MB mp3 slices for the OpenAI limit. Cost scales with audio duration, not
  with a hardcoded assumption; lower `mapWindowSeconds` to trade context for cost.
- **Silent / music-heavy segments** — energy envelope flags near-`-70 dB`
  stretches; heuristic scoring deprioritizes them, and the LLM is told to ground
  clips in transcript text (no speech ⇒ few/no candidates, which is correct).
- **Corrupt / non-media input** — `ffprobe` failure surfaces a clear error;
  missing audio ⇒ transcription is skipped and heuristic/energy still runs.
- **No speech / no transcript** — pipeline degrades to heuristic candidates or
  returns an empty clip list with a clear manifest note.
- **Duplicate/overlapping clips** — 1D non-max suppression (`dedupOverlap`,
  default 0.5) removes near-duplicates globally before top-N.
- **Transient API errors** — retries with exponential backoff + full jitter;
  a single failed window is isolated so one bad chunk never aborts the run.
- **Speed/cost** — `--heuristic` = zero API cost; `--copy` = fast cuts;
  `resolution 720p` and `crf` reduce render time; process windows concurrently
  (trivially parallel) for large jobs.
- **Vertical without cropping faces** — blurred-pad keeps the full frame and
  fills 9:16, the standard non-destructive Shorts/Reels treatment.

---

## Testing

```bash
npm run typecheck          # tsc strict
npm test                   # 22 unit tests (time, chunker, schema, rank, retry, prompt, srt)
npm run demo               # real ffmpeg E2E (synthetic video, heuristic, no key)

# LLM path E2E against a local mock OpenAI server (validates chunked ASR + JSON scoring):
node scripts/mock-openai.mjs &        # serves :8931
AIVC_LLM_BASE_URL=http://127.0.0.1:8931/v1 AIVC_LLM_API_KEY=test \
  ./node_modules/.bin/tsx scripts/llm-e2e.ts
```

All timestamps are float seconds internally, rendered as `HH:MM:SS.mmm` for
humans, and validated against the probed media duration before any cut.