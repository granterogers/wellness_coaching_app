import type { SupabaseClient } from '@supabase/supabase-js';
import { get, set } from 'idb-keyval';
import { outcome, type Answer } from '@/shared/queue';
import { containerOf, rowIsFresh, storedType, voiceNotePath } from '@/shared/voice';
import { localUserId } from './auth';
import { supabase } from './supabase';

/**
 * Voice notes waiting to reach Grant (brief §8): saved on the device first, then sent in the
 * background, again whenever the app opens, comes back online or is visible, until they land.
 *
 * Sending one is two steps, because the storage policy only takes a file for an existing row less
 * than an hour old: the row (its `client_generated_id` makes a resend land once), then the file
 * at the row's path. A row left waiting too long for its file (offline mid-send) is replaced by a
 * fresh one first. A note the server refuses for good (consent withdrawn, logging closed, the
 * daily cap) leaves the device, and so does a row it left without a file.
 *
 * Stored per account in IndexedDB, so signing out clears it with every other local store.
 */
export interface VoiceNote {
  /** The row's `client_generated_id`. */
  id: string;
  /** The file's name in the client's folder. */
  fileId: string;
  mimeType: string;
  durationSec: number;
  /** The audio itself (an ArrayBuffer: Blobs in IndexedDB have been unreliable on iOS). */
  audio: ArrayBuffer;
  recordedAt: string;
  failedSince?: string;
  faults?: number;
}

const storeKey = (userId: string) => `grw-voice:${userId}`;
/** A request that hasn't answered by then counts as no answer, so the outbox tries again later. */
export const VOICE_SEND_TIMEOUT_MS = 30_000;
export const VOICE_RETRY_MS = 30_000;

function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && 'locks' in navigator
    ? navigator.locks.request(name, () => task())
    : task();
}

async function read(userId: string): Promise<VoiceNote[]> {
  return (await get<VoiceNote[]>(storeKey(userId)).catch(() => undefined)) ?? [];
}

/** Changes the stored list under a lock shared by every tab. */
function change(userId: string, edit: (notes: VoiceNote[]) => VoiceNote[]): Promise<void> {
  return withLock('grw-voice', async () => {
    if (localUserId() !== userId) return;
    await set(storeKey(userId), edit(await read(userId)));
  });
}

/** The notes waiting on this device (for tests and the export of what hasn't been sent). */
export async function waitingVoiceNotes(): Promise<VoiceNote[]> {
  const userId = localUserId();
  return userId ? read(userId) : [];
}

/**
 * Saves a recording on the device and starts sending it. Resolves to false when it can't be kept
 * (nobody signed in, a type the bucket refuses, or the device's storage failed).
 */
export async function saveVoiceNote(
  recorded: { blob: Blob; mimeType: string; durationSec: number },
  send: () => Promise<unknown> = sendVoiceNotes,
): Promise<boolean> {
  const userId = localUserId();
  const mimeType = storedType(recorded.mimeType);
  if (!userId || !mimeType) return false;
  try {
    const note: VoiceNote = {
      id: crypto.randomUUID(),
      fileId: crypto.randomUUID(),
      mimeType,
      durationSec: recorded.durationSec,
      audio: await recorded.blob.arrayBuffer(),
      recordedAt: new Date().toISOString(),
    };
    await change(userId, (notes) => [...notes, note]);
  } catch {
    return false;
  }
  void send();
  return true;
}

type Result = 'sent' | 'later' | 'drop' | 'auth';
interface Reply {
  error: { code?: string | null } | null;
  status: number;
}
const answerOf = ({ error, status }: Reply): Answer => ({ status, code: error?.code ?? null });

/** Sends one note: its row, then its file. */
export async function sendVoiceNote(note: VoiceNote, userId: string, sb: SupabaseClient): Promise<Result> {
  const container = containerOf(note.mimeType);
  if (!container) return 'drop';
  const path = voiceNotePath(userId, note.fileId, container);
  const signal = AbortSignal.timeout(VOICE_SEND_TIMEOUT_MS);
  const read = (a: Answer) => outcome(a, note);
  const row = () =>
    sb
      .from('voice_notes')
      .insert({
        client_id: userId,
        storage_path: path,
        duration_sec: note.durationSec,
        mime_type: note.mimeType,
        client_generated_id: note.id,
      })
      .abortSignal(signal);

  let inserted = answerOf(await row());
  if (inserted.code === '23505') {
    // Sent before (an answer lost, or the app closed mid-send). Too old to take its file now?
    const found = await sb
      .from('voice_notes')
      .select('created_at')
      .eq('client_generated_id', note.id)
      .abortSignal(signal)
      .maybeSingle<{ created_at: string }>();
    if (found.error) return read(answerOf(found));
    if (found.data && !rowIsFresh(found.data.created_at)) {
      // The delete policy keeps a row whose file is there: nothing deleted means it arrived.
      const removed = await sb
        .from('voice_notes')
        .delete()
        .eq('client_generated_id', note.id)
        .select('id')
        .abortSignal(signal);
      if (removed.error) return read(answerOf(removed));
      if (removed.data.length === 0) return 'sent';
      inserted = answerOf(await row());
      if (inserted.code === '23505') return 'later'; // another tab is mid-send: next time
    }
  }
  // A 23505 left here is a fresh row from an earlier send: its file goes up now.
  const rowResult = read(inserted);
  if (rowResult !== 'sent') return rowResult;

  // Storage takes no abort signal: a send that hasn't answered in time is tried again later (a
  // copy that landed meanwhile then answers "already there").
  const uploaded = await Promise.race([
    sb.storage.from('voice-notes').upload(path, new Blob([note.audio], { type: `audio/${container}` }), {
      contentType: `audio/${container}`,
      upsert: false,
    }),
    new Promise<{ error: object }>((resolve) => {
      signal.addEventListener('abort', () => {
        resolve({ error: { status: 0 } });
      });
    }),
  ]);
  if (!uploaded.error) return 'sent';
  const status = storageStatus(uploaded.error);
  if (status === 409) return 'sent'; // already there: an earlier send landed
  const result = read({ status, code: null });
  if (result === 'drop') {
    // Refused for good: don't leave the coach a row with nothing to play.
    await sb.from('voice_notes').delete().eq('client_generated_id', note.id).abortSignal(signal);
  }
  return result;
}

/**
 * The HTTP status Storage meant: it answers 400 with the real one in `statusCode` ("409" for a
 * file already there, "403" for a policy refusal); no answer at all is 0.
 */
export function storageStatus(error: object): number {
  const coded = 'statusCode' in error ? Number(error.statusCode) : Number.NaN;
  if (Number.isInteger(coded) && coded >= 100) return coded;
  return 'status' in error && typeof error.status === 'number' ? error.status : 0;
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
      result = await withLock('grw-voice-send', () => sendAll(client));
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
    let result: Result;
    try {
      result = await sendVoiceNote(note, userId, sb);
    } catch {
      result = 'later';
    }
    if (result === 'sent' || result === 'drop') {
      await change(userId, (all) => all.filter((n) => n.id !== note.id));
      continue;
    }
    if (result === 'later') {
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

/** Sends waiting notes now, when back online or visible, and every VOICE_RETRY_MS while some wait. */
export function startSendingVoiceNotes(send: () => Promise<'done' | 'later'> = sendVoiceNotes): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const go = () => {
    void send().then((result) => {
      if (result !== 'done' && timer === null)
        timer = setTimeout(() => {
          timer = null;
          go();
        }, VOICE_RETRY_MS);
    });
  };
  const visible = () => {
    if (document.visibilityState === 'visible') go();
  };
  go();
  addEventListener('online', go);
  document.addEventListener('visibilitychange', visible);
  return () => {
    if (timer !== null) clearTimeout(timer);
    removeEventListener('online', go);
    document.removeEventListener('visibilitychange', visible);
  };
}
