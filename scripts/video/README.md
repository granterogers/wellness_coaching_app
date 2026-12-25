# Guide films

Two short films that show the app in use, with narration and soft music:

- **client**: signing in, getting started, Today, supplements, Week, Sessions and Me (phone).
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

The films land in `artifacts/video/` as `client-en.mp4` and `coach-en.mp4` (1920 × 1080), each with
captions beside it (`.vtt`). `artifacts/` is never committed.

## Your own voice

Every scene has an id and a line, in `scripts/video/films.ts` (client) and
`scripts/video/coach-film.ts` (coach). To narrate a scene yourself, record its line and save it as

```
artifacts/video/voice/client-en/<scene id>.m4a     (or .wav or .mp3)
artifacts/video/voice/coach-en/<scene id>.m4a
```

for example `artifacts/video/voice/client-en/08-tick.m4a`, then render again. A recording always wins
over the computer voice, so you can replace one scene, a few, or all of them. Each scene lasts as
long as its narration, so speak at your own pace: the film waits for you. A phone's voice memo in a
quiet room is enough; leave a second of silence at each end.

To change what is said, edit the scene's `say` line and render again (re-record that scene if you
had).

## Music

`scripts/video/music.py` composes the music each time (original, so no licence is needed). It is a
slow, warm piece in D major: pads, a soft electric piano, a whisper of shaker. `--seed` changes the
melody.

## Credits

Voice: Piper (piper-tts, GPL-3.0; used as a tool, nothing of it is in the films or the app),
voice "Cori", trained on a public-domain LibriVox reading. Music: original,
made by `music.py`. Fonts: the app's own (SIL Open Font License).
