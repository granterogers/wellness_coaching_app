import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { waitingVoiceNotes } from '@/adapters/voiceOutbox';
import { VIDEO_KEPT_DAYS } from '@/shared/videoNote';

/** How long "Record a video" waits for the count before letting the client go ahead. */
const CHECK_TIMEOUT_MS = 3000;

/**
 * When the client's video notes of the last 30 days were sent, plus those still on this device
 * (each once), in milliseconds: what `videoRoom` checks against the server's caps. Null when the
 * answer doesn't come (offline, a slow network), so the client can still record; the server decides.
 */
export async function videoTimes(): Promise<number[] | null> {
  const id = localUserId();
  if (!id) return null;
  const since = new Date(Date.now() - VIDEO_KEPT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  try {
    const db = await supabase();
    const [{ data, error }, waiting] = await Promise.all([
      db
        .from('voice_notes')
        .select('client_generated_id, created_at')
        .eq('client_id', id)
        .like('mime_type', 'video/%')
        .gt('created_at', since)
        // One try: a check that fails lets the client go ahead, so no waiting on retries.
        .retry(false)
        .abortSignal(AbortSignal.timeout(CHECK_TIMEOUT_MS)),
      waitingVoiceNotes(),
    ]);
    if (error) return null;
    const rows = data as { client_generated_id: string; created_at: string }[];
    const sent = new Set(rows.map((row) => row.client_generated_id));
    return [
      ...rows.map((row) => Date.parse(row.created_at)),
      ...waiting
        .filter((note) => note.mimeType.startsWith('video/') && !sent.has(note.id))
        .map((note) => Date.parse(note.recordedAt)),
    ].filter(Number.isFinite);
  } catch {
    return null;
  }
}
