# Guide films

Two short films that show the app in use, with narration and soft music:

- **client**: signing in, getting started (ending on the install step, the browser's own offer
  taken with one tap), the fact of the day as the installed app opens, Today (a practice opened,
  Start with its breathing guide, Watch how on a practice with the coach's demo video, the round
  tick, how it felt, a voice note and a video note, supplements, points and streak, a rest day), the
  reminder, Week and its reflection, Sessions (Join, Add to calendar, Book another session) and Me
  (a profile photo added, settings, the theme, Download my data). Portrait and full screen
  (1080 × 1920), as the client sees it on their own phone, with subtitles and a warm glow on each
  part of the screen as the voice names it. A plain, instructional script: what to tap and what
  happens.

The client's demo video and photo are stand-ins made on this machine at render time
(`demo/client.ts`, into `artifacts/video/demo/`): cat–cow as the practice's own line drawing,
arching and dipping on its tint, and a sunrise over hills for the photo, so no one is filmed or
pictured. The phone's photo picker and the browser's install dialog aren't part of the page, so the
film goes straight past them.

The subtitles never cover what they describe: they sit low, above the tab bar, and move to the top
(or just above or below it) whenever the lit part, the finger and what it is about to tap, or a
notification would be under them (`placeSubs` in `stage.ts`; a scene can also keep a part clear
without lighting it, `Director.keep`). The stand-in camera films a soft blur in the app's own tints,
so a video note records as on a phone.

- **coach**: the roster, inviting a client, a client's page, their programme, the library, bookings
  and usage (desktop).

They record the real app, built for tests and answered by demo data (fictional people, nothing from
the real back end), so they stay true to the app as it changes: re-render after a release.

## Render

Once per machine: ffmpeg, Python 3 with numpy and the free Piper voice in a virtual environment,
and the voice model:

```bash
python3 -m venv artifacts/video/venv && artifacts/video/venv/bin/pip install numpy piper-tts
```

```bash
mkdir -p artifacts/video/voices && cd artifacts/video/voices && for f in en_GB-cori-high.onnx en_GB-cori-high.onnx.json; do curl -LO "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/cori/high/$f"; done
```

Then, from the repository:

```bash
pnpm build:e2e
```

```bash
PYTHON=artifacts/video/venv/bin/python pnpm video client
```

```bash
PYTHON=artifacts/video/venv/bin/python pnpm video coach
```

The films land in `artifacts/video/` as `client-en.mp4` (1080 × 1920) and `coach-en.mp4`
(1920 × 1080), each with captions beside it (`.vtt`). `artifacts/` is never committed.

## The AI voice (client film)

The client film's words are the `client-guide` script in `scripts/voice/scripts.json`, the one the
AI voice reads (`scripts/voice/README.md`), so the film can't say something the script doesn't. A
scene's glows wait for phrases of its line, so after editing a line check `films.ts` still finds
them (`films.test.ts` checks that every phrase a scene waits for is in its line, in order). The voice
workflow returns one recording of the whole script; split it into the film's scenes with

```bash
artifacts/video/venv/bin/pip install faster-whisper
```

```bash
PYTHON=artifacts/video/venv/bin/python pnpm video:narrate client-guide path/to/client-guide.wav
```

It listens to the recording on this machine (Whisper `small.en`, downloaded once, about 500 MB),
lines the words it hears up with the script, and writes one clip per line to
`artifacts/video/voice/client-en-ai/`, plus each word's time (`timings.json`), which the subtitles
and the glows follow. Anything the voice said that isn't in the script (AI voices sometimes add a
sentence) is named in the output: left out when it falls between lines, kept (so listen to that
clip) when it falls inside one. It stops if the recording doesn't match the script, or if a line is
mostly missing from it. Then render as above.

A recording of your own (below) always wins over the AI clip, and is never overwritten. An AI clip
is used only while its line still reads the same in `scripts.json`: after editing a line, the film
falls back to Piper for it (and says so) until the voice workflow and `video:narrate` run again.
The closing card says "Voice: AI" only when an AI clip was used.

## Your own voice

Every scene has an id and a line: in `scripts/voice/scripts.json` for the client film (its scene
ids are the line ids), in `scripts/video/coach-film.ts` for the coach's. To narrate a scene yourself, record its line and save it as

```
artifacts/video/voice/client-en/<scene id>.m4a     (or .wav or .mp3)
artifacts/video/voice/coach-en/<scene id>.m4a
```

for example `artifacts/video/voice/client-en/08-tick.wav`, then render again. A recording always wins
over the computer voice, so you can replace one scene, a few, or all of them. Each scene lasts as
long as its narration, so speak at your own pace: the film waits for you. A phone's voice memo in a
quiet room is enough; leave a second of silence at each end.

To change what is said, edit the line and render again (re-record that scene if you had). A
recording of your own has no word timings, so its subtitles are timed evenly over it.

## Music

`scripts/video/music.py` composes the music each time (original, so no licence is needed). It is a
slow, warm piece in D major: pads, a soft electric piano, a whisper of shaker. `--seed` changes the
melody.

## Credits

Client film voice: Google Gemini text-to-speech, voice "Sulafat", labelled "Voice: AI" on the
closing card (`scripts/voice/README.md`). Subtitle timing: faster-whisper (MIT) with OpenAI's
Whisper `small.en` model (MIT), run on this machine; nothing is sent anywhere.
Coach film voice: Piper (piper-tts, GPL-3.0; used as a tool, nothing of it is in the films or the app),
voice "Cori", trained on a public-domain LibriVox reading. Music: original,
made by `music.py`. Fonts: the app's own (SIL Open Font License).
