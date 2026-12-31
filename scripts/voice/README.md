# AI voice-overs (Gemini text-to-speech, free tier)

The guide films' narration, spoken by Google's Gemini text-to-speech. A GitHub Actions workflow you
start by hand speaks one script and keeps the WAV as a download. Everything it makes is labelled
**Voice: AI**.

## The key (once)

1. Open [Google AI Studio](https://aistudio.google.com/apikey), sign in, choose **Create API key**,
   and create it in a **new project**. Never choose "Set up billing" or "Upgrade" for that project:
   with no billing account, Google can't charge it.
2. In GitHub: the repository → **Settings** → **Secrets and variables** → **Actions** → **New
   repository secret**. Name: `GEMINI_VOICE_KEY`. Paste the key. **Add secret**.

The key lives only in that secret. It is never in the code, a log or a chat; the workflow passes it
to the request header and nowhere else.

## Speak a script

GitHub → **Actions** → **voice** → **Run workflow**, then choose:

- **Script**: one of `scripts.json`'s scripts.
- **Voice**: one of Gemini's 30 voices (Sulafat, "warm", by default).
- **Model**: `gemini-3.8-flash-tts`, or `gemini-3.8-flash-lite-tts`, which has its own daily limit.
- **Layout**: `single` (as below) unless you want to try `turns`.
- **Lines** (optional): line ids, comma-separated (`10-reply,14-checkin`), to read only those lines,
  in the script's order and with its style, when only a few have changed. Empty reads the whole
  script. Split the recording into clips with `pnpm video:narrate <script> <wav> <the same ids>`
  (`scripts/video/README.md`).

When it finishes, the run's page has an artifact, `voice-ai-<script>-<voice>-<run>`, for 30 days:
the WAV (24 kHz, 16-bit, mono), its transcript, and `VOICE-AI.txt` with the model, voice and length.
The WAV's own comment field also reads "Voice: AI".

## Scripts

`scripts.json` holds the scripts. Each one has a **style** for the whole read and **lines**, each
with its `text`, a short acting `note`, and an optional `pause` after it (`short`, the default;
`long`; or `none`). A whole script goes in one request, with a `<short pause>` or `<long pause>`
between lines; exact silences are set later, when editing.

By default (`single`) the whole script goes as one text item, as in Google's example, with the
style followed by the notes in order ("Line by line: 1. … 2. …"). `turns` sends one text item per
line, each with its own style (the script's style, then the line's note); `auto` tries `turns` and
falls back to `single` if Google refuses it. Google's docs don't show `turns`, so listen to a run
before relying on it.

Only text that will be public anyway goes in a script: the free tier lets Google use what is sent,
and its reviewers may read it. The scripts are in this public repository, and the check refuses
email addresses, web addresses and long numbers.

## Limits

About 10 requests a day on the free tier, per Google project (not per key); they reset at midnight
Pacific time (8 am UK). A run uses one request. When Google says "too many requests", the run waits a
minute and tries again, at most twice. Once the main model's daily limit is used up, it moves to the
Lite model, and when that one's is used up too, it stops and says so.

The model has been reported adding a line of its own after the text. When the audio runs much longer
than the words need, the run shows a warning: listen to the end.

## Locally

```bash
GEMINI_VOICE_KEY=… node scripts/voice/generate.ts --script client-guide --out artifacts/voice
```

Add `--lines 16-week,17-messages` to read only those lines.

`pnpm exec vitest run scripts/voice` runs the tests, which use a fake Google and never the network.
