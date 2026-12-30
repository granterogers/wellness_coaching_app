/**
 * The film's picture, laid on the clock the narration is laid on.
 *
 * Chromium's screencast sends a frame only when something changes, stamped with the moment it was
 * drawn, and the stamps don't always arrive in order: a frame drawn 50–80 ms before the one just
 * received can come after it (72 times in the first 76 s of the client film, measured on
 * 2026-12-30). Laid end to end in arrival order, each late frame added the time it stepped back,
 * so the picture fell further behind the voice with every one: about 0.8 s at 0:08, 2.7 s at 1:15
 * and 4 s by 2:30. Here every frame is placed at its own stamp, so the picture at any moment is the
 * last frame drawn by then, and the film is exactly as long as the recording.
 */

export type Frame = { t: number; file: string };
/** A frame as the film shows it: from `at` seconds into the film, for `duration` seconds. */
export type Shot = { file: string; at: number; duration: number };

/** Times are written to the concat list to the microsecond, the concat demuxer's own unit. */
const MICRO = 1e6;
const micro = (s: number) => Math.round(s * MICRO);

/**
 * Each frame's place in the film, recorded from `start` to `end` (seconds, the frames' clock):
 * in stamp order, the first from 0, each until the next one's stamp, the last until the end. A
 * frame drawn at the same instant as a later one, or before filming began and replaced before it,
 * never shows.
 */
export function shots(frames: Frame[], start: number, end: number): Shot[] {
  const length = micro(end - start);
  if (length <= 0) throw new Error('The recording has no length.');
  const placed = frames
    .map((f, i) => ({ f, i, at: Math.min(Math.max(micro(f.t - start), 0), length) }))
    // In stamp order; frames stamped alike keep their arrival order, the last of them shown.
    .sort((a, b) => a.at - b.at || a.i - b.i);
  const kept = placed.filter((p, k) => p.at < length && p.at !== placed[k + 1]?.at);
  const first = kept[0];
  if (!first) throw new Error('No frames were recorded.');
  // Until the first frame arrives, the film holds it: the stage is already drawn by then.
  first.at = 0;
  return kept.map((p, k) => {
    const next = kept[k + 1]?.at ?? length;
    return { file: p.f.file, at: p.at / MICRO, duration: (next - p.at) / MICRO };
  });
}

/** The concat demuxer's list for the shots (its last file is listed twice: its duration counts). */
export function concatList(list: Shot[]): string {
  const last = list.at(-1);
  if (!last) throw new Error('No frames were recorded.');
  const lines = list.flatMap((s) => [`file '${s.file}'`, `duration ${s.duration.toFixed(6)}`]);
  return [...lines, `file '${last.file}'`].join('\n');
}

/** The most the picture may be off its narration before a render fails, in seconds. */
export const MAX_DRIFT = 0.3;

/**
 * How far each frame of the film is from where the narration expects it, in seconds (positive:
 * the picture is late), the worst in each scene: a frame's place in the list (the durations
 * before it, added up as the encoder does) against its own stamp, and the encoded picture's length
 * against the recording's. The first frame is left out (it is held from the start on purpose), and
 * so is a frame stamped before filming began.
 */
export function drift(
  list: Shot[],
  frames: Frame[],
  start: number,
  end: number,
  marks: { id: string; t: number }[],
  encoded: number,
): { scene: string; drift: number }[] {
  const stamp = new Map(frames.map((f) => [f.file, f.t]));
  const worst = new Map<string, number>();
  let pos = 0;
  list.forEach((s, k) => {
    const t = stamp.get(s.file);
    if (t === undefined) throw new Error(`${s.file} is not a recorded frame.`);
    if (k > 0 && t >= start) {
      const scene = marks.filter((m) => m.t <= t).at(-1)?.id ?? 'start';
      const d = pos - (t - start);
      if (Math.abs(d) > Math.abs(worst.get(scene) ?? 0)) worst.set(scene, d);
      else if (!worst.has(scene)) worst.set(scene, d);
    }
    pos += s.duration;
  });
  return [
    ...[...worst].map(([scene, d]) => ({ scene, drift: d })),
    { scene: 'length', drift: encoded - (end - start) },
  ];
}
