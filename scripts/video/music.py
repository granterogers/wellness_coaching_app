"""Original, royalty-free background music for the app's guide videos (scripts/video).

A calm, slow piece in D major: warm pads, a soft electric-piano arpeggio with a stereo echo, a sub
bass, a whisper of shaker and a long reverb. Seeded, so the same length gives the same music. It ends
on the home chord, so it can close a film.

    python3 -I scripts/video/music.py --seconds 180 --out artifacts/video/music.wav

Only the standard library and numpy.
"""

from __future__ import annotations

import argparse
import wave

import numpy as np

RATE = 44_100
BPM = 72.0
BEAT = 60.0 / BPM
BAR = 4 * BEAT
CHORD_BARS = 2

# Dmaj9, Bm9, Gmaj7(add 13), A6sus2: MIDI notes, low to high. The last chord of a film is D again.
PROGRESSION = [
    [50, 57, 61, 64, 66, 69],
    [47, 54, 57, 61, 62, 66],
    [43, 50, 54, 59, 62, 64],
    [45, 52, 54, 59, 61, 64],
]
HOME = PROGRESSION[0]


def hz(note: float) -> float:
    return 440.0 * 2.0 ** ((note - 69) / 12)


def one_pole_lowpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    """A soft 18 dB/octave low-pass, zero-phase, applied in the frequency domain."""
    size = 1 << int(np.ceil(np.log2(max(2, len(x)))))
    spectrum = np.fft.rfft(x, size)
    f = np.fft.rfftfreq(size, 1 / RATE)
    spectrum *= (1 + (f / cutoff) ** 2) ** -1.5
    return np.fft.irfft(spectrum, size)[: len(x)]


def envelope(n: int, attack: float, release: float) -> np.ndarray:
    t = np.arange(n) / RATE
    dur = n / RATE
    env = np.minimum(1.0, t / attack) * np.minimum(1.0, np.maximum(0.0, (dur - t) / release))
    return env**1.5


def pad(notes: list[int], seconds: float, rng: np.random.Generator) -> np.ndarray:
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    out = np.zeros((n, 2))
    for note in notes[1:]:
        for detune, side in ((-0.07, 0), (0.0, None), (0.08, 1)):
            f = hz(note + detune)
            phase = rng.uniform(0, 2 * np.pi)
            # A soft saw: a few harmonics with falling weight.
            wave_ = sum(np.sin(2 * np.pi * f * k * t + phase * k) / k**1.3 for k in range(1, 7))
            if side is None:
                out += wave_[:, None] * 0.5
            else:
                out[:, side] += wave_
    out[:, 0] = one_pole_lowpass(out[:, 0], 900)
    out[:, 1] = one_pole_lowpass(out[:, 1], 950)
    # A slow swell inside the chord.
    swell = 0.75 + 0.25 * np.sin(2 * np.pi * t / seconds - np.pi / 2)
    return out * envelope(n, 1.6, 1.8)[:, None] * swell[:, None] * 0.05


def epiano(note: int, seconds: float, velocity: float) -> np.ndarray:
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    f = hz(note)
    mod = np.sin(2 * np.pi * f * 2 * t) * 1.2 * np.exp(-t * 6)
    tone = np.sin(2 * np.pi * f * t + mod) * np.exp(-t * 2.2)
    tone += 0.25 * np.sin(2 * np.pi * f * 4 * t) * np.exp(-t * 9)
    attack = np.minimum(1.0, t / 0.009)
    return tone * attack * velocity * 0.09


def bass(note: int, seconds: float) -> np.ndarray:
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    tone = np.sin(2 * np.pi * hz(note - 12) * t) + 0.15 * np.sin(2 * np.pi * hz(note) * t)
    return tone * envelope(n, 0.25, 0.9) * 0.11


def shaker(seconds: float, rng: np.random.Generator) -> np.ndarray:
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    noise = rng.standard_normal(n)
    noise = noise - one_pole_lowpass(noise, 5000)
    return noise * np.exp(-t * 40) * 0.006


def add(buffer: np.ndarray, sound: np.ndarray, at: float, pan: float = 0.0) -> None:
    start = int(at * RATE)
    if start >= len(buffer):
        return
    if sound.ndim == 1:
        left = np.sqrt(0.5 * (1 - pan))
        right = np.sqrt(0.5 * (1 + pan))
        sound = np.stack([sound * left, sound * right], axis=1)
    end = min(len(buffer), start + len(sound))
    buffer[start:end] += sound[: end - start]


def echo(x: np.ndarray, delay: float, feedback: float, mix: float) -> np.ndarray:
    """A ping-pong echo: each repeat swaps sides and loses its brightness."""
    d = int(delay * RATE)
    out = x.copy()
    tap = x.copy()
    for i in range(6):
        tap = np.roll(tap, d, axis=0)
        tap[:d] = 0
        tap = tap[:, ::-1] * feedback
        tap[:, 0] = one_pole_lowpass(tap[:, 0], 3500 - i * 400)
        tap[:, 1] = one_pole_lowpass(tap[:, 1], 3500 - i * 400)
        out += tap * mix
    return out


def reverb(x: np.ndarray, seconds: float, mix: float, rng: np.random.Generator) -> np.ndarray:
    """Convolution with decaying stereo noise, by overlap-add FFT blocks."""
    m = int(seconds * RATE)
    t = np.arange(m) / RATE
    decay = np.exp(-t * 6.9 / seconds)
    ir = rng.standard_normal((m, 2)) * decay[:, None]
    ir[:, 0] = one_pole_lowpass(ir[:, 0], 4500)
    ir[:, 1] = one_pole_lowpass(ir[:, 1], 4200)
    ir /= np.sqrt(np.sum(ir**2, axis=0))
    block = 1 << 16
    size = 1 << int(np.ceil(np.log2(block + m)))
    spectra = [np.fft.rfft(ir[:, c], size) for c in range(2)]
    wet = np.zeros((len(x) + m, 2))
    for start in range(0, len(x), block):
        seg = x[start : start + block]
        for c in range(2):
            y = np.fft.irfft(np.fft.rfft(seg[:, c], size) * spectra[c], size)
            end = min(len(wet), start + size)
            wet[start:end, c] += y[: end - start]
    return x * (1 - mix) + wet[: len(x)] * mix * 3.0


def compose(seconds: float, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    total = int((seconds + 4) * RATE)
    out = np.zeros((total, 2))
    keys = np.zeros((total, 2))
    chord_len = CHORD_BARS * BAR
    n_chords = int(np.ceil(seconds / chord_len))
    for i in range(n_chords):
        at = i * chord_len
        notes = HOME if i == n_chords - 1 else PROGRESSION[i % len(PROGRESSION)]
        add(out, pad(notes, chord_len + 1.8, rng), at)
        for b in range(CHORD_BARS):
            add(out, bass(notes[0], BAR + 0.6), at + b * BAR)
        # The arpeggio: sparse eighths over the upper chord tones, an octave up, never two the same.
        if i > 0 or seconds < 20:
            upper = [x + 12 for x in notes[2:]]
            last = -1
            for k in range(CHORD_BARS * 8):
                if rng.random() < (0.38 if i == n_chords - 1 else 0.55):
                    choice = int(rng.integers(len(upper)))
                    if choice == last:
                        choice = (choice + 1) % len(upper)
                    last = choice
                    swing = 0.04 if k % 2 else 0.0
                    add(keys, epiano(upper[choice], 2.6, 0.55 + 0.45 * rng.random()), at + k * BEAT / 2 + swing,
                        pan=float(rng.uniform(-0.5, 0.5)))
        if 0 < i < n_chords - 1:
            for k in range(CHORD_BARS * 4):
                add(out, shaker(0.2, rng), at + k * BEAT + BEAT / 2, pan=0.3)
    out += echo(keys, BEAT * 0.75, 0.42, 0.55)
    out = reverb(out, 3.8, 0.38, rng)
    out = out[: int(seconds * RATE)]
    # Fade in, fade out, gentle saturation, -1 dBFS peak.
    n = len(out)
    t = np.arange(n) / RATE
    fade = np.minimum(1.0, t / 3.0) * np.minimum(1.0, (seconds - t) / 4.0)
    out *= np.clip(fade, 0, 1)[:, None]
    out = np.tanh(out * 1.4) / 1.4
    out *= 10 ** (-1 / 20) / max(1e-9, float(np.max(np.abs(out))))
    return out


def write(path: str, audio: np.ndarray) -> None:
    pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm.tobytes())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=float, required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args()
    write(args.out, compose(args.seconds, args.seed))


if __name__ == "__main__":
    main()
