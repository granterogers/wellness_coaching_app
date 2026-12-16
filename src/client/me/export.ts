import { supabase } from '@/adapters/supabase';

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
 * whose upload never landed has no file; the data still lists it.
 */
export async function downloadMyData(now = new Date()): Promise<ExportResult> {
  try {
    const sb = await supabase();
    const exported = await sb.rpc('export_my_data');
    if (exported.error) return 'failed';
    const data = exported.data as Record<string, unknown>;
    const notes = Array.isArray(data.voice_notes) ? (data.voice_notes as VoiceNoteRow[]) : [];
    const files: Record<string, Uint8Array> = {};
    const bucket = sb.storage.from('voice-notes');
    for (let i = 0; i < notes.length; i += FILE_PARALLEL) {
      const batch = notes.slice(i, i + FILE_PARALLEL);
      const got = await Promise.all(batch.map((n) => bucket.download(n.storage_path)));
      for (const [j, r] of got.entries()) {
        const path = (batch[j] as VoiceNoteRow).storage_path;
        if (r.data) files[path] = new Uint8Array(await r.data.arrayBuffer());
        else if (!isMissing(r.error)) return 'failed';
      }
    }
    const zip = await buildArchive(data, files);
    save(zip, `gr-wellness-my-data-${now.toISOString().slice(0, 10)}.zip`);
    return 'done';
  } catch {
    return 'failed';
  }
}

/** A file that isn't there (an upload that never landed) is left out; anything else stops. */
function isMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const status = 'status' in error ? error.status : 'statusCode' in error ? error.statusCode : null;
  return status === 404 || status === 400 || status === '404' || status === '400';
}

/**
 * `my-data.json` (readable, indented) and `voice-notes/<file>` for each file, named as the data
 * names them. Audio is already compressed, so it is stored as it is.
 */
export async function buildArchive(data: unknown, files: Record<string, Uint8Array>): Promise<Uint8Array> {
  const { strToU8, zipSync } = await import('fflate');
  const entries: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    'my-data.json': strToU8(JSON.stringify(data, null, 2)),
  };
  for (const [path, bytes] of Object.entries(files))
    entries[`voice-notes/${path.slice(path.indexOf('/') + 1)}`] = [bytes, { level: 0 }];
  return zipSync(entries);
}

function save(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  // Long enough for the browser to start saving it.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}
