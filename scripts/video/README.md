# Guide films

Two short films that show the app in use, with narration and soft music:

- **client**: signing in, getting started (ending on the install step, the browser's own offer
  taken with one tap), the fact of the day as the installed app opens, Today (a practice opened,
  Start with its breathing guide, Watch how on a practice with the coach's demo video, the round
  tick, how it felt, a voice note and a video note, supplements, points and streak, a rest day), the
  reminder, Week and its reflection with the coach's weekly questions, Progress (the month just
  ended, the weeks, feelings and reflections), Messages from Sessions (the tab's dot, a reply from
  the coach), Sessions (Join, Add to calendar, Book another session) and Me (a profile photo added,
  settings, the theme, Download my data). The demo clock is a Friday at the start of December, so
  the reflection is open and Progress leads with November. Portrait and full screen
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

- **coach** (desktop, about six minutes): signing in with the authenticator code, the client list
  and its flags, inviting, a client's page (charts, voice and video notes, Reply on a voice note and
  the Messages thread, consent, health answers, private notes, points and rest days, sessions, weekly
  questions added from a suggestion and their answers, the pre-session brief, pausing, ending or app
  membership), their programme (editing a practice, adding one, supplements, the next programme), the
  library (a practice's words, guide and studies, a recording chosen or made with Record here, a demo
  video made smaller on the computer), bookings, email updates (address and code, what to send with
  the message alert, a test email) and usage. Its
  subtitles sit on their own line between the window and the chapter, so they never cover the app.

Record here records from Chromium's fake microphone, which is given a soft, phrased tone
(`microphoneClip` in `render.ts`; its default beep is judged silent). Chromium on Linux has no AAC
encoder, so the coach film's page gets a stand-in `AudioEncoder` for AAC that hands back real AAC
frames made by ffmpeg from the demo recording (`demo/aac-stand-in.ts`); every other codec goes to
the real encoder.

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

To check a few scenes without filming the whole thing, name them by the start of their ids:
`pnpm video coach --only 17-,18-` writes `coach-en-only.mp4`. A scene filmed on its own opens its
page first (the coach film signs in for it).

Each render serves the app on port 4177; to film two at once, give one another port:
`VIDEO_PORT=4178 pnpm video client`.

Each frame of the picture is placed at the moment Chromium drew it, and each scene's narration and
subtitles start when the page gets to the scene, so the picture stays on the voice
(`scripts/video/timeline.ts`; DECISIONS 2026-12-30). The render stops if any frame of the list it
encodes is more than 0.3 s from its stamp, or the encoded picture's length is more than 0.3 s from
the recording's, and prints the worst offset as `Picture against narration: worst … s`. Film on a quiet
machine: a busy one is still in sync, but its scenes take longer than their lines, which leaves
silences between them (a render at a load of 20 on four cores ran 4 min 35 s instead of 2 min 50 s).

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

The coach film works the same way with the `coach-guide` script: `coach-film.ts` reads each scene's
line from `scripts.json` (`coach-film.test.ts` checks every phrase it waits for), and

```bash
PYTHON=artifacts/video/venv/bin/python pnpm video:narrate coach-guide path/to/coach-guide.wav
```

writes its clips to `artifacts/video/voice/coach-en-ai/`.

After changing or adding a few lines, have the voice read only those (the workflow's `lines` input,
`scripts/voice/README.md`), then name the same ids after the recording:

```bash
PYTHON=artifacts/video/venv/bin/python pnpm video:narrate coach-guide path/to/coach-guide.wav 10-reply,14-checkin
```

Only those clips are written, and their timings are merged into `timings.json`; the other clips stay
as they were.

## Your own voice

Every scene has an id and a line, in `scripts/voice/scripts.json` (`client-guide` for the client
film, `coach-guide` for the coach's; the scene ids are the line ids). To narrate a scene yourself, record its line and save it as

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

## The film on /guide

The client film is shown to clients at `/guide`, linked from the invite email and from Me
(DECISIONS 2026-12-30). A smaller copy is kept in `public/films/` and deployed with the app (Pages
takes at most 25 MiB a file). After a re-render, from the repository:

```bash
ffmpeg -y -i artifacts/video/client-en.mp4 -vf scale=720:1280:flags=lanczos -c:v libx264 -preset slow -crf 25 -profile:v high -level 4.0 -pix_fmt yuv420p -c:a aac -b:a 112k -ac 2 -movflags +faststart -map_metadata -1 public/films/client-guide-en.mp4
```

```bash
ffmpeg -y -ss 120.0 -i artifacts/video/client-en.mp4 -frames:v 1 -vf scale=720:1280:flags=lanczos -q:v 4 -map_metadata -1 public/films/client-guide-en.jpg
```

```bash
cp artifacts/video/client-en.vtt public/films/client-guide-en.vtt
```

Aim for 8 to 12 MB (raise the CRF by one or two if it grows past that), check a frame with
subtitles is still sharp, and check the poster: a frame from inside the film with no logo,
wordmark, headline or subtitle (120.0 s is Week's rings, just before its line; pick another second if the film changes). Keep the names: the page, the service worker's exclusions and
`e2e/guide-film.spec.ts` use them, and browsers pick up the new film within a day
(`/films/*` caches for 86400 s). If the film's length moves outside 2½ to 3 minutes, update the
page's and the email's "under three minutes" and the e2e check of its duration.

## Music

`scripts/video/music.py` composes the music each time (original, so no licence is needed). It is a
slow, warm piece in D major: pads, a soft electric piano, a whisper of shaker. `--seed` changes the
melody.

## Credits

Client film voice: Google Gemini text-to-speech, voice "Sulafat", labelled "Voice: AI" on the
closing card (`scripts/voice/README.md`). Subtitle timing: faster-whisper (MIT) with OpenAI's
Whisper `small.en` model (MIT), run on this machine; nothing is sent anywhere.
Coach film voice: the same, Google Gemini text-to-speech, voice "Sulafat", labelled "Voice: AI".
Fallback voice for a line with no AI clip: Piper (piper-tts, GPL-3.0; used as a tool, nothing of it
is in the films or the app), voice "Cori", trained on a public-domain LibriVox reading. The coach
film's demo photos, video note, recording and demo clip are drawn by ffmpeg (shapes and tones, no
real person). Music: original,
made by `music.py`. Fonts: the app's own (SIL Open Font License).
