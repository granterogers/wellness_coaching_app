/**
 * Lines up a recorded narration with its script (scripts/voice/scripts.json): a speech recogniser's
 * word timings (scripts/video/transcribe.py) are matched to the script's words, so each line gets its
 * own clip and each word its moment, for the film's scenes and subtitles. Words the recogniser heard
 * that aren't in the script (text-to-speech has been known to add a sentence of its own) are left
 * out when they fall between lines; inside a line's clip they stay, and are named.
 */

export type Heard = { w: string; start: number; end: number };
export type Word = { text: string; start: number; end: number };
export type LineTiming = {
  id: string;
  /** The clip, in seconds of the recording. */
  from: number;
  to: number;
  /** Each script word, in seconds from the clip's start. */
  words: Word[];
};
/** Speech the script doesn't have; `line` names the clip it falls inside, which keeps it. */
export type Extra = { from: number; to: number; text: string; line?: string };

/** Lower case, letters and digits only, so "Today." matches "today" and "six-digit" splits like the recogniser's "six -digit". */
export function norm(word: string): string[] {
  return word
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .split(/[\s-]+/)
    .map((w) => w.replace(/[^a-z0-9']/g, '').replace(/^'+|'+$/g, ''))
    .filter(Boolean);
}

type Token = { key: string; line: number; word: number };

function scriptTokens(lines: { text: string }[]): { tokens: Token[]; words: string[][] } {
  const tokens: Token[] = [];
  const words = lines.map((l) => l.text.split(/\s+/).filter(Boolean));
  words.forEach((ws, line) => {
    ws.forEach((w, word) => {
      for (const key of norm(w)) tokens.push({ key, line, word });
    });
  });
  return { tokens, words };
}

function heardTokens(heard: Heard[]): { key: string; at: number }[] {
  return heard.flatMap((h, at) => norm(h.w).map((key) => ({ key, at })));
}

/** Longest common subsequence of two token lists: pairs of indices that match, in order. */
export function lcs(a: string[], b: string[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i] as Uint16Array;
    const below = dp[i + 1] as Uint16Array;
    for (let j = m - 1; j >= 0; j--) {
      row[j] =
        a[i] === b[j] ? (below[j + 1] as number) + 1 : Math.max(below[j] as number, row[j + 1] as number);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (((dp[i + 1] as Uint16Array)[j] as number) >= ((dp[i] as Uint16Array)[j + 1] as number)) i++;
    else j++;
  }
  return pairs;
}

/**
 * A word said twice nearby (the script's "And" and an added sentence's "And") matches either copy;
 * the longest-match pass takes the first. Each match moves to the copy that sits closest to the
 * neighbouring words of its own line, within the order the other matches allow.
 */
function settle(
  pairs: [number, number][],
  tokens: Token[],
  ht: { key: string; at: number }[],
  heard: Heard[],
): void {
  const time = (hi: number) => heard[(ht[hi] as { at: number }).at] as Heard;
  for (let pass = 0; pass < 2; pass++) {
    const used = new Set(pairs.map(([, h]) => h));
    pairs.forEach((pair, k) => {
      const [ti, hi] = pair;
      const t = tokens[ti] as Token;
      const prev = pairs[k - 1];
      const next = pairs[k + 1];
      const lo = prev ? prev[1] + 1 : 0;
      const hiBound = next ? next[1] - 1 : ht.length - 1;
      const samePrev = prev && (tokens[prev[0]] as Token).line === t.line ? prev : undefined;
      const sameNext = next && (tokens[next[0]] as Token).line === t.line ? next : undefined;
      if (!samePrev && !sameNext) return;
      const cost = (c: number) =>
        (samePrev ? Math.max(0, time(c).start - time(samePrev[1]).end) : 0) +
        (sameNext ? Math.max(0, time(sameNext[1]).start - time(c).end) : 0);
      let best = hi;
      for (let c = lo; c <= hiBound; c++) {
        if (c === hi || used.has(c) || (ht[c] as { key: string }).key !== t.key) continue;
        if (cost(c) + 0.05 < cost(best)) best = c;
      }
      if (best !== hi) {
        used.delete(hi);
        used.add(best);
        pair[1] = best;
      }
    });
  }
}

/**
 * Times every script word from the recogniser's words: matched words take the heard word's times;
 * the rest take unclaimed heard words beside them, or a short moment by a matched neighbour. Throws
 * when the recording doesn't fit the script: too few of its words heard, or a line mostly missing
 * (left out by the voice), so no clip carries another line's speech.
 */
export function align(
  lines: { id: string; text: string }[],
  heard: Heard[],
): { lines: LineTiming[]; extras: Extra[]; matched: number } {
  const { tokens, words } = scriptTokens(lines);
  const ht = heardTokens(heard);
  const pairs = lcs(
    tokens.map((t) => t.key),
    ht.map((h) => h.key),
  );
  settle(pairs, tokens, ht, heard);
  if (tokens.length === 0 || pairs.length < tokens.length * 0.6) {
    throw new Error(
      `Only ${String(pairs.length)} of ${String(tokens.length)} script words were heard: is this the right recording?`,
    );
  }
  // A line mostly unheard was skipped (or garbled): its clip would hold its neighbours' speech.
  const heardPerLine = new Array<number>(lines.length).fill(0);
  const perLine = new Array<number>(lines.length).fill(0);
  for (const t of tokens) perLine[t.line] = (perLine[t.line] as number) + 1;
  for (const [ti] of pairs) {
    const line = (tokens[ti] as Token).line;
    heardPerLine[line] = (heardPerLine[line] as number) + 1;
  }
  lines.forEach((l, i) => {
    if ((heardPerLine[i] as number) < (perLine[i] as number) * 0.5) {
      throw new Error(
        `Line "${l.id}": only ${String(heardPerLine[i])} of ${String(perLine[i])} words heard. Did the voice leave it out?`,
      );
    }
  });
  // Each script word's times, from its matched tokens.
  const times = words.map((ws) => ws.map((): { start?: number; end?: number } => ({})));
  for (const [ti, hi] of pairs) {
    const t = tokens[ti] as Token;
    const h = heard[(ht[hi] as { at: number }).at] as Heard;
    const slot = (times[t.line] as { start?: number; end?: number }[])[t.word] as {
      start?: number;
      end?: number;
    };
    slot.start = Math.min(slot.start ?? h.start, h.start);
    slot.end = Math.max(slot.end ?? h.end, h.end);
  }
  // Words the recogniser misheard: each run of them takes the unclaimed heard words next to it, if
  // they run on without a pause (a misheard "Go on" heard as "Kuon"), or else a short moment
  // beside its matched neighbour. Heard words left over are speech the script doesn't have.
  const claimed = new Set(pairs.map(([, hi]) => (ht[hi] as { at: number }).at));
  const flat = times.flat();
  const lineOf = words.flatMap((ws, li) => ws.map(() => li));
  const heardAt = (i: number) => heard[i] as Heard;
  // For each matched script word, the heard words it took (first and last index).
  const span = new Map<number, [number, number]>();
  let wordIndex = 0;
  const offsets = words.map((ws) => {
    const o = wordIndex;
    wordIndex += ws.length;
    return o;
  });
  for (const [ti, hi] of pairs) {
    const t = tokens[ti] as Token;
    const fi = (offsets[t.line] as number) + t.word;
    const at = (ht[hi] as { at: number }).at;
    const cur = span.get(fi);
    span.set(fi, cur ? [Math.min(cur[0], at), Math.max(cur[1], at)] : [at, at]);
  }
  const PAUSE = 0.35;
  let i = 0;
  while (i < flat.length) {
    if (flat[i]?.start !== undefined) {
      i++;
      continue;
    }
    let j = i;
    while (j < flat.length && flat[j]?.start === undefined) j++;
    // Script words i..j-1 are unheard; p = i-1 and n = j are matched (or the ends).
    const p = i - 1;
    const n = j < flat.length ? j : -1;
    const lo = p >= 0 ? (span.get(p) as [number, number])[1] + 1 : 0;
    const hi = n >= 0 ? (span.get(n) as [number, number])[0] - 1 : heard.length - 1;
    const free: number[] = [];
    for (let h = lo; h <= hi; h++) if (!claimed.has(h)) free.push(h);
    const gap = Array.from({ length: j - i }, (_, k) => i + k);
    const withNext = n >= 0 ? gap.filter((g) => lineOf[g] === lineOf[n]) : [];
    const withPrev = gap.filter((g) => !withNext.includes(g));
    const place = (ws: number[], hs: number[], fallback: [number, number]) => {
      const [a, b] =
        hs.length > 0 ? [heardAt(hs[0] as number).start, heardAt(hs.at(-1) as number).end] : fallback;
      hs.forEach((h) => claimed.add(h));
      ws.forEach((w, k) => {
        const slot = flat[w] as { start?: number; end?: number };
        slot.start = a + ((b - a) * k) / ws.length;
        slot.end = a + ((b - a) * (k + 1)) / ws.length;
      });
    };
    if (withNext.length > 0) {
      const next = flat[n] as { start: number };
      const take: number[] = [];
      let edge = next.start;
      for (let k = free.length - 1; k >= 0 && take.length < withNext.length + 1; k--) {
        const h = heardAt(free[k] as number);
        if (edge - h.end > PAUSE) break;
        take.unshift(free[k] as number);
        edge = h.start;
      }
      free.splice(free.length - take.length, take.length);
      place(withNext, take, [next.start - 0.25 * withNext.length, next.start]);
    }
    if (withPrev.length > 0) {
      const prev = p >= 0 ? (flat[p] as { end: number }) : { end: heard[0]?.start ?? 0 };
      const take: number[] = [];
      let edge = prev.end;
      for (let k = 0; k < free.length && take.length < withPrev.length + 1; k++) {
        const h = heardAt(free[k] as number);
        if (h.start - edge > PAUSE) break;
        take.push(free[k] as number);
        edge = h.end;
      }
      place(withPrev, take, [prev.end, prev.end + 0.25 * withPrev.length]);
    }
    i = j;
  }

  const absolute = times.map((ws, li) =>
    ws.map((s, wi) => ({
      text: (words[li] as string[])[wi] as string,
      start: s.start ?? 0,
      end: s.end ?? 0,
    })),
  );
  const out: LineTiming[] = absolute.map((ws, li) => {
    const first = ws[0] as Word;
    const last = ws.at(-1) as Word;
    const prevEnd = li > 0 ? ((absolute[li - 1] as Word[]).at(-1) as Word).end : 0;
    const nextStart = li < absolute.length - 1 ? ((absolute[li + 1] as Word[])[0] as Word).start : Infinity;
    // A breath either side, never past halfway to the neighbouring lines.
    const from = Math.max(li > 0 ? (prevEnd + first.start) / 2 : 0, first.start - 0.12, 0);
    const to = Math.min(last.end + 0.25, Number.isFinite(nextStart) ? (last.end + nextStart) / 2 : Infinity);
    return {
      id: (lines[li] as { id: string }).id,
      from: round(from),
      to: round(to),
      words: ws.map((w) => ({ text: w.text, start: round(w.start - from), end: round(w.end - from) })),
    };
  });

  // Heard words no script word claimed, in runs: speech the script doesn't have.
  const extras: Extra[] = [];
  let run: Heard[] = [];
  const flush = () => {
    if (run.length >= 3) {
      const from = (run[0] as Heard).start;
      const to = (run.at(-1) as Heard).end;
      const inside = out.find((l) => from < l.to && to > l.from);
      extras.push({
        from: round(from),
        to: round(to),
        text: run.map((h) => h.w).join(' '),
        ...(inside ? { line: inside.id } : {}),
      });
    }
    run = [];
  };
  heard.forEach((h, i) => {
    if (claimed.has(i)) flush();
    else run.push(h);
  });
  flush();
  return { lines: out, extras, matched: pairs.length / tokens.length };
}

function round(s: number): number {
  return Math.round(s * 1000) / 1000;
}

/**
 * A clip's word timings with each word starting when it is said. The recogniser that times the AI
 * voice's clips can hang the pause after a comma or a full stop on the next word ("Past" over 1.06 s
 * after a full stop, "and" over 0.66 s after a comma), and the subtitles then lit it early. A line's
 * first word, or one after punctuation, lasting more than 0.2 s beyond what its letters take to say
 * (0.15 s and 0.07 s a letter, generous for this voice) starts that long before its end instead.
 * Any other word keeps its time: a long one in mid-phrase ("M4A") is said slowly.
 */
export function whenSaid(words: Word[]): Word[] {
  return words.map((w, i) => {
    const after = i === 0 || /[,.;:?!—]$/.test((words[i - 1]?.text ?? '').replace(/[”’"')\]]+$/u, ''));
    const said = 0.15 + 0.07 * w.text.replace(/[^\p{L}\p{N}]/gu, '').length;
    return after && w.end - w.start > said + 0.2 ? { ...w, start: round(w.end - said) } : w;
  });
}

export type Cue = { start: number; end: number; words: Word[] };

/**
 * A line's subtitles: a few words at a time (at most `max` characters), broken after punctuation
 * where it can, each shown from its first word until the next cue.
 */
export function cues(words: Word[], max = 30): Cue[] {
  const out: Cue[] = [];
  let cur: Word[] = [];
  const len = (ws: Word[]) => ws.reduce((n, w) => n + w.text.length + 1, -1);
  for (const w of words) {
    if (cur.length > 0 && len([...cur, w]) > max) {
      // Prefer to break after the last punctuation in the cue, if it leaves at least two words.
      const at = cur.findLastIndex(
        (x, i) => i >= 1 && i < cur.length - 1 && /[,.;:?!—]$/.test(x.text.replace(/[”’"')\]]+$/u, '')),
      );
      if (at >= 1) {
        out.push({ start: 0, end: 0, words: cur.slice(0, at + 1) });
        cur = cur.slice(at + 1);
        // What's left can still be too long with the next word.
        if (len([...cur, w]) > max) {
          out.push({ start: 0, end: 0, words: cur });
          cur = [];
        }
      } else {
        out.push({ start: 0, end: 0, words: cur });
        cur = [];
      }
    }
    cur.push(w);
    if (/[.?!]$/.test(w.text) && len(cur) >= max * 0.4) {
      out.push({ start: 0, end: 0, words: cur });
      cur = [];
    }
  }
  if (cur.length > 0) out.push({ start: 0, end: 0, words: cur });
  return out.map((c, i) => {
    const next = out[i + 1];
    const start = (c.words[0] as Word).start;
    const lastEnd = (c.words.at(-1) as Word).end;
    const end = next ? Math.max(lastEnd, (next.words[0] as Word).start - 0.02) : lastEnd + 0.4;
    return { start, end: round(end), words: c.words };
  });
}

/** The moment a phrase starts being spoken, in seconds from the clip's start. */
export function moment(words: Word[], phrase: string): number {
  const want = norm(phrase);
  const flat = words.flatMap((w, i) => norm(w.text).map((key) => ({ key, i })));
  for (let s = 0; s + want.length <= flat.length; s++) {
    if (want.length > 0 && want.every((k, j) => flat[s + j]?.key === k)) {
      return (words[(flat[s] as { i: number }).i] as Word).start;
    }
  }
  throw new Error(`"${phrase}" isn't in the line: ${words.map((w) => w.text).join(' ')}`);
}
