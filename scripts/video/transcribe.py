"""Word timings for a narration, from a local speech recogniser (faster-whisper; nothing leaves the
machine). Prints JSON: [{"w": word, "start": s, "end": s}, ...].

  python -I scripts/video/transcribe.py narration.wav > heard.json
"""
import json
import subprocess
import sys

import numpy as np
from faster_whisper import WhisperModel


def main() -> None:
    # Decoded here, as 16 kHz mono float, so no audio library beyond ffmpeg is needed.
    pcm = np.frombuffer(
        subprocess.run(
            ["ffmpeg", "-v", "error", "-i", sys.argv[1], "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
            capture_output=True,
            check=True,
        ).stdout,
        np.float32,
    )
    model = WhisperModel("small.en", device="cpu", compute_type="int8")
    segments, _ = model.transcribe(pcm, word_timestamps=True, language="en", beam_size=5)
    words = [
        {"w": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)}
        for s in segments
        for w in s.words
    ]
    json.dump(words, sys.stdout)


if __name__ == "__main__":
    main()
