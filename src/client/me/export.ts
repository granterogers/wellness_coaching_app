import { supabase } from '@/adapters/supabase';
import { localDateIn } from '@/shared/time';

/** A voice note as `export_my_data()` lists it. */
interface VoiceNoteRow {
  storage_path: string;
}

/** Done; or nothing to download, because the data or a file couldn't be fetched. */
export type ExportResult = 'done' | 'failed';

const FILE_PARALLEL = 4;

/**
 * Download my data (brief §8, §15): everything `export_my_data()` returns, plus the audio of each
 * voice note, zipped in the browser. Files are fetched with the client's own session (the storage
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
    const bucket = sb.storage.from('voice-notes');
    for (let i = 0; i < notes.length; i += FILE_PARALLEL) {
      const batch = notes.slice(i, i + FILE_PARALLEL);
      const got = await Promise.all(batch.map((n) => bucket.download(n.storage_path)));
      for (const [j, r] of got.entries()) {
        const path = (batch[j] as VoiceNoteRow).storage_path;
        if (r.data) archive.addVoiceNote(path, new Uint8Array(await r.data.arrayBuffer()));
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
 * token, so only its `NoSuchKey` code tells them apart (pinned in voice_notes_test.ts).
 */
export function isMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  return ('code' in error && error.code === 'NoSuchKey') || ('status' in error && error.status === 404);
}

/**
 * `my-data.json` (readable, indented) and `voice-notes/<file>` for each file, named as the data
 * names them. Audio is already compressed, so it is stored as it is.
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
    addVoiceNote(path: string, bytes: Uint8Array) {
      const entry = new ZipPassThrough(`voice-notes/${path.slice(path.indexOf('/') + 1)}`);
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

let lastUrl: string | null = null;

function save(zip: Blob, name: string) {
  // The last download's link stays until the next one or until the page goes, so a slow "Save?"
  // prompt (iOS) never finds it gone.
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  const url = URL.createObjectURL(zip);
  lastUrl = url;
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
}

if (typeof window !== 'undefined')
  window.addEventListener('pagehide', () => {
    if (lastUrl) URL.revokeObjectURL(lastUrl);
    lastUrl = null;
  });
