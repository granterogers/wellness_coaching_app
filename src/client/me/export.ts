import { supabase } from '@/adapters/supabase';
import { PHOTO_BUCKET, photoOwner } from '@/shared/photo';
import { localDateIn } from '@/shared/time';
import { noteKindOf } from '@/shared/videoNote';

/** A voice or video note as `export_my_data()` lists it. */
interface VoiceNoteRow {
  storage_path: string;
  mime_type?: string;
}

/** A video note's file is in video-notes (DECISIONS 2026-12-28); a voice note's in voice-notes. */
const isVideoRow = (n: VoiceNoteRow) => noteKindOf(n.mime_type ?? '') === 'video';

/** Done; or nothing to download, because the data or a file couldn't be fetched. */
export type ExportResult = 'done' | 'failed';

const FILE_PARALLEL = 4;

/**
 * Download my data (brief §8, §15): everything `export_my_data()` returns, plus the audio of each
 * voice note, the file of each video note (from its own bucket) and the profile photo, zipped in the browser. Files are fetched with the client's own session (the storage
 * policies let a client read their own folder), so no link to them is ever created. A voice note
 * whose upload never landed has no file; the data still lists it. Each file goes into the ZIP as
 * it arrives, so a long history isn't held in memory several times over.
 */
export async function downloadMyData(timeZone: string, now = new Date()): Promise<ExportResult> {
  try {
    const sb = await supabase();
    const exported = await sb.rpc('export_my_data');
    if (exported.error) return 'failed';
    const data = exported.data as Record<string, unknown>;
    const notes = Array.isArray(data.voice_notes) ? (data.voice_notes as VoiceNoteRow[]) : [];
    const archive = await startArchive();
    archive.addData(data);
    const profile = data.profile as { avatar_path?: unknown } | null | undefined;
    const photo = typeof profile?.avatar_path === 'string' ? profile.avatar_path : null;
    if (photo && photoOwner(photo)) {
      const r = await sb.storage.from(PHOTO_BUCKET).download(photo);
      if (r.data) archive.addPhoto(new Uint8Array(await r.data.arrayBuffer()));
      else if (!isMissing(r.error)) return 'failed';
    }
    const voice = sb.storage.from('voice-notes');
    const video = sb.storage.from('video-notes');
    for (let i = 0; i < notes.length; i += FILE_PARALLEL) {
      const batch = notes.slice(i, i + FILE_PARALLEL);
      const got = await Promise.all(
        batch.map((n) => (isVideoRow(n) ? video : voice).download(n.storage_path)),
      );
      for (const [j, r] of got.entries()) {
        const row = batch[j] as VoiceNoteRow;
        const bytes = r.data ? new Uint8Array(await r.data.arrayBuffer()) : null;
        if (bytes && isVideoRow(row)) archive.addVideoNote(row.storage_path, bytes);
        else if (bytes) archive.addVoiceNote(row.storage_path, bytes);
        else if (!isMissing(r.error)) return 'failed';
      }
    }
    save(archive.finish(), `gr-wellness-my-data-${localDateIn(now, timeZone)}.zip`);
    return 'done';
  } catch {
    return 'failed';
  }
}

/**
 * A file that was never uploaded is left out; anything else (an expired session, a server fault)
 * stops. Storage answers HTTP 400 with `statusCode: "404"` for both a missing file and a refused
 * token, so only its `NoSuchKey` code tells them apart (pinned in voice_notes_test.ts). A bare 404
 * with no code counts too, as storage-js's own `exists()` reads it; a 404 with another code doesn't.
 */
export function isMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const code = 'code' in error ? error.code : undefined;
  return code === 'NoSuchKey' || ('status' in error && error.status === 404 && code === undefined);
}

/**
 * `my-data.json` (readable, indented), `profile-photo.jpg` (with a photo), `voice-notes/<file>` for
 * each voice note and `video-notes/<file>` for each video note, named as the data names them.
 * Photos, audio and video are already compressed, so they are stored as they are.
 */
export async function startArchive() {
  const { Zip, ZipDeflate, ZipPassThrough, strToU8 } = await import('fflate');
  const chunks: Uint8Array[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else chunks.push(chunk);
  });
  return {
    addData(data: unknown) {
      const entry = new ZipDeflate('my-data.json', { level: 6 });
      zip.add(entry);
      entry.push(strToU8(JSON.stringify(data, null, 2)), true);
    },
    addPhoto(bytes: Uint8Array) {
      const entry = new ZipPassThrough('profile-photo.jpg');
      zip.add(entry);
      entry.push(bytes, true);
    },
    addVoiceNote(path: string, bytes: Uint8Array) {
      const entry = new ZipPassThrough(`voice-notes/${path.slice(path.indexOf('/') + 1)}`);
      zip.add(entry);
      entry.push(bytes, true);
    },
    addVideoNote(path: string, bytes: Uint8Array) {
      const entry = new ZipPassThrough(`video-notes/${path.slice(path.indexOf('/') + 1)}`);
      zip.add(entry);
      entry.push(bytes, true);
    },
    finish(): Blob {
      zip.end();
      if (failure) throw failure;
      return new Blob(chunks as BlobPart[], { type: 'application/zip' });
    },
  };
}

/** How long a download's link (and the ZIP behind it) is kept: ample for a slow "Save?" prompt. */
export const KEEP_URL_MS = 5 * 60_000;
let lastUrl: string | null = null;

function release() {
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = null;
}

function save(zip: Blob, name: string) {
  // The link stays until the next download, the page going, or five minutes, whichever is first,
  // so a slow "Save?" prompt (iOS) never finds it gone and an installed app doesn't hold the ZIP.
  release();
  const url = URL.createObjectURL(zip);
  lastUrl = url;
  setTimeout(() => {
    if (lastUrl === url) release();
  }, KEEP_URL_MS);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', release);
