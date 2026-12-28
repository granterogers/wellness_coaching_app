import type { SupabaseClient } from '@supabase/supabase-js';
import { del, get, set } from 'idb-keyval';
import { backoffDelay, VOICE_BACKOFF_MS } from '@/shared/backoff';
import { outcome, serverFault, type Answer } from '@/shared/queue';
import { noteFileOf } from '@/shared/videoNote';
import { rowIsFresh } from '@/shared/voice';
import { localUserId } from './auth';
import { supabase } from './supabase';

/**
 * Voice and video notes waiting to reach Grant (brief §8; video notes DECISIONS 2026-12-28, their
 * files in their own bucket, `noteFileOf`): saved on the device first, then sent in the
 * background, again whenever the app opens, comes back online or is visible, until they land.
 *
 * Sending one is two steps, because the storage policy only takes a file for an existing row less
 * than an hour old: the row (its `client_generated_id` makes a resend land once), then the file
 * at the row's path. A row left waiting too long for its file (offline mid-send) is replaced by a
 * fresh one, judged by the device clock first and, when the upload is refused anyway (a clock
 * that's wrong), once more on the server's word. A note the server refuses for good (consent
 * withdrawn, logging closed, the daily cap) leaves the device, and so does a row it left without
 * a file. Only real server faults count towards giving up; being offline never does.
 *
 * Stored per account in IndexedDB: the list (without audio) under one key and each note's audio
 * under its own, so a change to the list never rewrites every recording. Signing out clears both
 * with every other local store.
 */
export interface VoiceNote {
  /** The row's `client_generated_id`. */
  id: string;
  /** The file's name in the client's folder. */
  fileId: string;
  mimeType: string;
  durationSec: number;
  recordedAt: string;
  failedSince?: string;
  faults?: number;
}

const listKey = (userId: string) => `grw-voice:${userId}`;
const audioKey = (userId: string, id: string) => `grw-voice-audio:${userId}:${id}`;
/** A request that hasn't answered by then counts as no answer, so the outbox tries again later. */
export const VOICE_SEND_TIMEOUT_MS = 30_000;
/** Uploads still running in this tab (one that timed out may yet land): never two of one file. */
const uploading = new Set<string>();
/** The first wait before trying again while notes wait; later waits grow (shared/backoff.ts). */
export const VOICE_RETRY_MS = VOICE_BACKOFF_MS[0] ?? 30_000;

function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && 'locks' in navigator
    ? navigator.locks.request(name, () => task())
    : task();
}

/** The stored list; a failed read throws, so nothing is ever written over a list not seen. */
async function readList(userId: string): Promise<VoiceNote[]> {
  return (await get<VoiceNote[]>(listKey(userId))) ?? [];
}

async function read(userId: string): Promise<VoiceNote[]> {
  return readList(userId).catch(() => []);
}

/** Changes the stored list under a lock shared by every tab. */
function change(userId: string, edit: (notes: VoiceNote[]) => VoiceNote[]): Promise<void> {
  return withLock('grw-voice', async () => {
    if (localUserId() !== userId) return;
    await set(listKey(userId), edit(await readList(userId)));
  });
}

/** Takes a note off the device: out of the list first, then its audio. */
async function forget(userId: string, id: string): Promise<void> {
  await change(userId, (all) => all.filter((n) => n.id !== id));
  await del(audioKey(userId, id)).catch(() => undefined);
}

/** The notes waiting on this device (without their audio). */
export async function waitingVoiceNotes(): Promise<VoiceNote[]> {
  const userId = localUserId();
  return userId ? read(userId) : [];
}

/** A waiting note's audio, for tests. */
export async function voiceNoteAudio(id: string): Promise<ArrayBuffer | undefined> {
  const userId = localUserId();
  return userId ? get<ArrayBuffer>(audioKey(userId, id)).catch(() => undefined) : undefined;
}

export type SaveResult = 'saved' | 'empty' | 'tooLarge' | 'failed';

/** Called once the server has taken a note saved on this device (its row and its file), by note. */
const landing = new Map<string, () => void>();
/** How long saving a note waits for its first try at sending (keepAndSend). */
export const NOTE_LANDING_WAIT_MS = 10_000;

/**
 * Saves a recording (a voice note, or a video note by its type) on the device and starts sending
 * it. 'empty' when nothing was captured, 'tooLarge' over its bucket's limit, 'failed' when it can't
 * be kept (nobody signed in, a type neither bucket takes, or the device's storage failed).
 */
export async function saveVoiceNote(
  recorded: { blob: Blob; mimeType: string; durationSec: number },
  send: () => Promise<unknown> = sendVoiceNotes,
  landed?: () => void,
): Promise<SaveResult> {
  const userId = localUserId();
  const file = noteFileOf(recorded.mimeType);
  if (!userId || !file) return 'failed';
  const { mimeType } = file;
  if (recorded.blob.size === 0) return 'empty';
  if (recorded.blob.size > file.maxBytes) return 'tooLarge';
  const note: VoiceNote = {
    id: crypto.randomUUID(),
    fileId: crypto.randomUUID(),
    mimeType,
    durationSec: recorded.durationSec,
    recordedAt: new Date().toISOString(),
  };
  try {
    // The audio first: a listed note always has its audio.
    await set(audioKey(userId, note.id), await recorded.blob.arrayBuffer());
    await change(userId, (notes) => [...notes, note]);
  } catch {
    await del(audioKey(userId, note.id)).catch(() => undefined);
    return 'failed';
  }
  if (landed) landing.set(note.id, landed);
  void send().catch(() => undefined);
  return 'saved';
}

/**
 * Saves a recording as saveVoiceNote does, then waits for its first try at sending (at most
 * NOTE_LANDING_WAIT_MS), so a feeling picked meanwhile can say the recording went with it
 * (`feedback.spoken`, DECISIONS 2026-12-28). `landed` is called once the server has taken the note,
 * on this try or a later one; never for a note kept on the device only, or one the server refused.
 */
export async function keepAndSend(
  recorded: { blob: Blob; mimeType: string; durationSec: number },
  landed: () => void,
  send: () => Promise<unknown> = sendVoiceNotes,
  waitMs: number = NOTE_LANDING_WAIT_MS,
): Promise<SaveResult> {
  let first: Promise<unknown> = Promise.resolve();
  let arrived: () => void = () => undefined;
  const arrival = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const saved = await saveVoiceNote(
    recorded,
    () => (first = send()),
    () => {
      arrived();
      landed();
    },
  );
  if (saved !== 'saved') return saved;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, waitMs);
  });
  try {
    await Promise.race([arrival, first.catch(() => undefined), late]);
  } finally {
    clearTimeout(timer);
  }
  return saved;
}

type Result = 'sent' | 'later' | 'drop' | 'auth';
/** What one attempt came to, and whether a server fault (not being offline) is to blame. */
export interface Attempt {
  result: Result;
  fault: boolean;
}
interface Reply {
  error: { code?: string | null } | null;
  status: number;
}
const answerOf = ({ error, status }: Reply): Answer => ({ status, code: error?.code ?? null });

/**
 * The HTTP status Storage meant: it answers 400 with the real one in `statusCode` ("409" for a
 * file already there, "403" for a policy refusal); no answer at all is 0.
 */
export function storageStatus(error: object): number {
  const coded = 'statusCode' in error ? Number(error.statusCode) : Number.NaN;
  if (Number.isInteger(coded) && coded >= 100) return coded;
  return 'status' in error && typeof error.status === 'number' ? error.status : 0;
}

/** Sends one note: its row, then its file. */
export async function sendVoiceNote(
  note: VoiceNote,
  audio: ArrayBuffer,
  userId: string,
  sb: SupabaseClient,
): Promise<Attempt> {
  const file = noteFileOf(note.mimeType);
  if (!file) return { result: 'drop', fault: false };
  const path = file.path(userId, note.fileId);
  /** Each request gets its own time, so a slow first step doesn't starve the next. */
  const timeout = () => AbortSignal.timeout(VOICE_SEND_TIMEOUT_MS);
  const read = (a: Answer): Attempt => ({ result: outcome(a, note), fault: serverFault(a) });
  const sent: Attempt = { result: 'sent', fault: false };
  const insert = async () =>
    answerOf(
      await sb
        .from('voice_notes')
        .insert({
          client_id: userId,
          storage_path: path,
          duration_sec: note.durationSec,
          mime_type: note.mimeType,
          client_generated_id: note.id,
        })
        .abortSignal(timeout()),
    );
  /** Deletes the row; true when one went (the delete policy keeps a row whose file is there). */
  const removeRow = async (): Promise<Answer | boolean> => {
    const removed = await sb
      .from('voice_notes')
      .delete()
      .eq('client_generated_id', note.id)
      .select('id')
      .abortSignal(timeout());
    return removed.error ? answerOf(removed) : removed.data.length > 0;
  };
  /** Replaces a row too old for its file with a fresh one. */
  const renew = async (): Promise<Attempt | null> => {
    const removed = await removeRow();
    if (typeof removed !== 'boolean') return read(removed);
    if (!removed) return sent; // the file is there: it arrived
    const again = await insert();
    if (again.code === '23505') return { result: 'later', fault: false }; // another tab mid-send
    const r = read(again);
    return r.result === 'sent' ? null : r;
  };
  const upload = async (): Promise<number> => {
    // Still going from an earlier try: wait for it rather than send the file twice at once.
    if (uploading.has(path)) return 0;
    uploading.add(path);
    const going = sb.storage
      .from(file.bucket)
      .upload(path, new Blob([audio], { type: file.contentType }), {
        contentType: file.contentType,
        upsert: false,
      })
      .then(
        (answered) => (answered.error ? storageStatus(answered.error) : 200),
        () => 0,
      )
      .finally(() => {
        uploading.delete(path);
      });
    // Storage takes no abort signal: one that hasn't answered in time is tried again later (a copy
    // that landed meanwhile then answers "already there").
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<number>((resolve) => {
      timer = setTimeout(() => {
        resolve(0);
      }, VOICE_SEND_TIMEOUT_MS);
    });
    try {
      return await Promise.race([going, late]);
    } finally {
      clearTimeout(timer);
    }
  };

  const inserted = await insert();
  if (inserted.code === '23505') {
    // Sent before (an answer lost, or the app closed mid-send). Too old to take its file now?
    const found = await sb
      .from('voice_notes')
      .select('created_at')
      .eq('client_generated_id', note.id)
      .abortSignal(timeout())
      .maybeSingle<{ created_at: string }>();
    if (found.error) return read(answerOf(found));
    if (found.data && !rowIsFresh(found.data.created_at)) {
      const renewed = await renew();
      if (renewed) return renewed;
    }
  } else {
    const r = read(inserted);
    if (r.result !== 'sent') return r;
  }

  let status = await upload();
  if (status === 403) {
    // Refused: the row may be older than the device's clock said. Renew it once on the server's
    // word (the row's own policy re-checks consent and logging), then try the file again.
    const renewed = await renew();
    if (renewed) return renewed;
    status = await upload();
  }
  if (status >= 200 && status < 300) return sent;
  if (status === 409) return sent; // already there: an earlier send landed
  const result = read({ status, code: null });
  if (result.result === 'drop') {
    // Refused for good: don't leave the coach a row with nothing to play.
    await removeRow().catch(() => undefined);
  }
  return result;
}

let running: Promise<'done' | 'later'> | null = null;
/** Asked again while a send was running (back online mid-send): go round once more after it. */
let asks = 0;

/**
 * Sends every waiting note, oldest first, one tab at a time. Resolves to 'later' when some are
 * still waiting (offline, or the server failed), so the caller can try again. A call while a send
 * is running isn't lost: the send goes round again once it ends, and both callers get that result.
 */
export function sendVoiceNotes(client?: SupabaseClient): Promise<'done' | 'later'> {
  if (running) {
    asks++;
    return running;
  }
  running = (async () => {
    let result: 'done' | 'later';
    let seen: number;
    do {
      seen = asks;
      result = await withLock('grw-voice-send', () => sendAll(client)).catch(() => 'later' as const);
    } while (asks !== seen);
    return result;
  })().finally(() => {
    running = null;
  });
  return running;
}

async function sendAll(client?: SupabaseClient): Promise<'done' | 'later'> {
  const userId = localUserId();
  if (!userId) return 'done';
  const notes = await read(userId);
  if (notes.length === 0) return 'done';
  let sb: SupabaseClient;
  try {
    sb = client ?? (await supabase());
  } catch {
    return 'later';
  }
  for (const note of notes) {
    if (localUserId() !== userId) return 'done';
    let audio: ArrayBuffer | undefined;
    try {
      audio = await get<ArrayBuffer>(audioKey(userId, note.id));
    } catch {
      return 'later'; // the device's storage failed this time: the audio may well be there
    }
    let attempt: Attempt;
    if (!audio)
      attempt = { result: 'drop', fault: false }; // nothing to send: the device lost it
    else {
      try {
        attempt = await sendVoiceNote(note, audio, userId, sb);
      } catch {
        attempt = { result: 'later', fault: false };
      }
    }
    if (attempt.result === 'sent' || attempt.result === 'drop') {
      await forget(userId, note.id);
      const landed = landing.get(note.id);
      landing.delete(note.id);
      if (attempt.result === 'sent') landed?.();
      continue;
    }
    if (attempt.fault) {
      const now = new Date().toISOString();
      await change(userId, (all) =>
        all.map((n) =>
          n.id === note.id ? { ...n, faults: (n.faults ?? 0) + 1, failedSince: n.failedSince ?? now } : n,
        ),
      );
    }
    return 'later'; // offline, signed out or a fault: the rest wait for the next try
  }
  return 'done';
}

/**
 * Sends waiting notes now, when back online or visible, and again while some wait: first within
 * VOICE_RETRY_MS, then less often the longer the server keeps failing (up to every 10 minutes,
 * with jitter; shared/backoff.ts). A send that empties the outbox, coming back online and the app
 * becoming visible again start the waits from the beginning.
 */
export function startSendingVoiceNotes(
  send: () => Promise<'done' | 'later'> = sendVoiceNotes,
  random: () => number = Math.random,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Retries in a row that still left notes waiting. */
  let failures = 0;
  let stopped = false;
  const go = () => {
    void send()
      .catch(() => 'later' as const)
      .then((result) => {
        // Every note has gone: nothing to retry until the next chance (online, visible), which
        // starts the waits again from the shortest.
        if (result === 'done') return;
        if (timer !== null || stopped) return;
        failures++;
        timer = setTimeout(
          () => {
            timer = null;
            go();
          },
          backoffDelay(failures, random()),
        );
      });
  };
  /** A fresh chance (online, visible): forget the waits so far and try now. */
  const fresh = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    failures = 0;
    go();
  };
  const visible = () => {
    if (document.visibilityState === 'visible') fresh();
  };
  go();
  addEventListener('online', fresh);
  document.addEventListener('visibilitychange', visible);
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    removeEventListener('online', fresh);
    document.removeEventListener('visibilitychange', visible);
  };
}
