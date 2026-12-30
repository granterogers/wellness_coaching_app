import { useMutation, useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import { demoRoom } from '@/shared/demoVideo';
import { guideOf, type Practice, type PracticeRow } from '@/shared/library';
import { isPracticeType } from '@/shared/practice';

// Off the ['coach'] key: the roster's pulses refresh everything under it, and the library changes
// only when the coach writes here.
export const LIBRARY_KEY = ['coach-library'] as const;

const COLUMNS =
  'id, type, title_en, title_es, instructions_en, instructions_es, duration_min, media_url, is_template, ' +
  'archived_at, illustration, daypart, timer, breath_pattern, benefits_en, benefits_es, research, audio_path, ' +
  'video_path, ' +
  'programme_items(programmes(status))';

type Row = {
  id: string;
  type: string;
  title_en: string;
  title_es: string;
  instructions_en: string;
  instructions_es: string;
  duration_min: number;
  media_url: string | null;
  is_template: boolean;
  archived_at: string | null;
  illustration?: unknown;
  daypart?: unknown;
  timer?: unknown;
  breath_pattern?: unknown;
  benefits_en?: unknown;
  benefits_es?: unknown;
  research?: unknown;
  audio_path?: unknown;
  video_path?: unknown;
  programme_items: { programmes: { status: string } | null }[];
};

export class LibraryFailed extends Error {
  constructor(
    what: string,
    /** The database refused it for a reason the page can name. */
    readonly reason:
      | 'inUse'
      | 'used'
      | 'network'
      | 'upload'
      | 'videoUpload'
      | 'room'
      | 'recordingRoom'
      | 'videoLate'
      | null = null,
  ) {
    super(`Practice library: couldn't ${what}`);
    this.name = 'LibraryFailed';
  }
}

function practiceOf(r: Row): Practice | null {
  if (!isPracticeType(r.type)) return null;
  return {
    id: r.id,
    type: r.type,
    titleEn: r.title_en,
    titleEs: r.title_es,
    instructionsEn: r.instructions_en,
    instructionsEs: r.instructions_es,
    durationMin: r.duration_min,
    mediaUrl: r.media_url,
    isTemplate: r.is_template,
    archivedAt: r.archived_at,
    ...guideOf(r),
    inUse: r.programme_items.some((i) => i.programmes !== null && i.programmes.status !== 'draft'),
    used: r.programme_items.length > 0,
  };
}

/** The coach's own practices, current and archived, with whether programmes use them. */
export function usePractices() {
  return useQuery({
    queryKey: LIBRARY_KEY,
    queryFn: async (): Promise<Practice[]> => {
      const coach = localUserId();
      if (coach === null) throw new LibraryFailed('load (signed out)');
      const sb = await supabase();
      const res = await sb
        .from('practices')
        .select(COLUMNS)
        .eq('coach_id', coach)
        .overrideTypes<Row[], { merge: false }>();
      if (res.error) throw new LibraryFailed('load');
      return res.data.map(practiceOf).filter((p): p is Practice => p !== null);
    },
    networkMode: 'online',
  });
}

/**
 * Adds a practice or changes one. Nothing is queued: offline it fails at once, so what the library
 * shows is what was kept. A new practice carries an id made on the device (`id`, kept by the form
 * while it is open), so a save sent again after a lost answer lands once: the duplicate key means
 * the first one landed, and this one writes the same row over it.
 *
 * A type or length change on a practice a started programme uses is refused by the database
 * (`practices_guard`, 23514); `changesFixed` says the save changes either, so only then is a 23514
 * named as that (any other failed check is a plain failure).
 */
export const AUDIO_BUCKET = 'practice-audio';

/** A recording chosen in the form, with the path it goes to (made once, so a retry lands on it). */
export type NewRecording = { file: File; path: string; contentType: string };

/** The demo videos (DECISIONS 2026-12-29): `{coach id}/{uuid}.mp4`, MP4 only. */
export const VIDEO_BUCKET = 'practice-video';

/** A demo video made in the form (encoded on the device), with the path it goes to (made once). */
export type NewVideo = { blob: Blob; path: string; seconds: number };

/**
 * How long an upload may take before the save stops waiting for it: a minute, and a second for
 * every 100 kB (an uplink of 800 kbit/s), so a 24 MB video waits about five minutes. Storage's
 * upload can't be cancelled, so a stalled one is treated as an answer that never came: it may still
 * land, and the form keeps its path for the next save.
 */
export function uploadWaitMs(bytes: number): number {
  return 60_000 + Math.ceil(bytes / 100_000) * 1000;
}

/**
 * Storage's answer to an upload: `created` (this call put the file there), `there` (it was there
 * already: an earlier try of the same save landed), `lost` (no answer in time: it may still land),
 * or `refused`.
 */
async function put(
  sb: Awaited<ReturnType<typeof supabase>>,
  bucket: string,
  path: string,
  body: Blob,
  contentType: string,
): Promise<'created' | 'there' | 'lost' | 'refused'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'lost'>((resolve) => {
    timer = setTimeout(() => {
      resolve('lost');
    }, uploadWaitMs(body.size));
  });
  const answer = sb.storage
    .from(bucket)
    .upload(path, body, { contentType, upsert: false })
    .then((up) =>
      !up.error ? 'created' : isDuplicate(up.error) ? 'there' : isLost(up.error) ? 'lost' : 'refused',
    )
    .catch(() => 'lost' as const);
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Storage's answer when the request never got one (offline, or the connection dropped). */
function isLost(error: { message: string }): boolean {
  const e = error as { message: string; statusCode?: unknown; status?: unknown; name?: unknown };
  return e.name === 'StorageUnknownError' || (e.statusCode === undefined && e.status === undefined);
}

export type SavePractice = {
  id: string;
  isNew: boolean;
  row: PracticeRow;
  changesFixed: boolean;
  /** A new file for this save, or null. */
  recording?: NewRecording | null;
  /**
   * The recordings this practice may still hold a file for: the one the form opened with, the one
   * the library reads now, and any a save whose answer was lost may have named. Each that the kept
   * save no longer names is removed.
   */
  storedAudio?: readonly (string | null)[];
  /** A new demo video for this save, or null. */
  video?: NewVideo | null;
  /** The demo videos this practice may still hold a file for, as `storedAudio`. */
  storedVideo?: readonly (string | null)[];
};

/**
 * The recording and the demo video go up first, then the practice names them; only once that is
 * kept does an old file go (a replaced or removed one). If the save is refused, a new file goes too,
 * but only one this very call put there: a file that was there already came from an earlier try of
 * the same save, whose answer was lost, and that try may have committed, so a practice may name it
 * (as may anything in `storedAudio` or `storedVideo`). Those stay for the next kept save to sort out,
 * or the hourly purge (a video no practice names). Removing is best effort: a file left over costs
 * storage, never a client's access (only a practice's own path is signed).
 */
export async function savePractice({
  id,
  isNew,
  row,
  changesFixed,
  recording = null,
  storedAudio = [],
  video = null,
  storedVideo = [],
}: SavePractice): Promise<void> {
  const sb = await supabase();
  const bucket = sb.storage.from(AUDIO_BUCKET);
  const videos = sb.storage.from(VIDEO_BUCKET);
  // The new files this call put there, which no save can have named yet.
  const ours = { audio: null as string | null, video: null as string | null };
  const dropOurs = async () => {
    if (ours.audio !== null && !storedAudio.includes(ours.audio))
      await bucket.remove([ours.audio]).catch(() => undefined);
    if (ours.video !== null && !storedVideo.includes(ours.video))
      await videos.remove([ours.video]).catch(() => undefined);
  };
  if (recording) {
    const up = await put(sb, AUDIO_BUCKET, recording.path, recording.file, recording.contentType);
    if (up === 'lost') throw new LibraryFailed('upload', 'network');
    if (up === 'refused') {
      // Recordings count against the room every bucket shares (850 MiB): say so when that's why.
      const space = await videoSpace().catch(() => null);
      const full = space !== null && demoRoom(space.allUsed, space.allCap) < recording.file.size;
      throw new LibraryFailed('upload', full ? 'recordingRoom' : 'upload');
    }
    if (up === 'created') ours.audio = recording.path;
    row = { ...row, audio_path: recording.path };
  }
  if (video) {
    const up = await put(sb, VIDEO_BUCKET, video.path, video.blob, 'video/mp4');
    if (up === 'lost' || up === 'refused') {
      // A recording this call put there goes either way: no write has named it.
      await dropOurs();
      if (up === 'lost') throw new LibraryFailed('upload', 'network');
      // The room is the likeliest reason (another tab may have used it): say so when it is.
      const room = await videoRoom().catch(() => null);
      throw new LibraryFailed('upload', room !== null && room < video.blob.size ? 'room' : 'videoUpload');
    }
    if (up === 'created') ours.video = video.path;
    row = { ...row, video_path: video.path };
  }
  try {
    await write(sb, { id, isNew, row, changesFixed, late: video !== null });
  } catch (e) {
    // A refusal wrote nothing, so the new files this call put there go. An answer that never came
    // may have followed a write that committed (or one still on its way), so they stay: the form
    // passes them in `storedAudio` and `storedVideo` with the next save.
    if (!(e instanceof LibraryFailed) || e.reason !== 'network') await dropOurs();
    throw e;
  }
  const gone = [...new Set(storedAudio)].filter((p): p is string => p !== null && p !== row.audio_path);
  if (gone.length > 0) await bucket.remove(gone).catch(() => undefined);
  const goneVideos = [...new Set(storedVideo)].filter((p): p is string => p !== null && p !== row.video_path);
  if (goneVideos.length > 0) await videos.remove(goneVideos).catch(() => undefined);
}

export function useSavePractice() {
  return useMutation({
    networkMode: 'always',
    mutationFn: savePractice,
    onSettled: () => {
      // The room is read again in the background: the page never waits for it.
      void queryClient.invalidateQueries({ queryKey: VIDEO_SPACE_KEY });
      return queryClient.invalidateQueries({ queryKey: LIBRARY_KEY });
    },
  });
}

/** Storage's answer to an upload whose file is there already (an earlier try of the same save). */
function isDuplicate(error: { message: string }): boolean {
  const e = error as { message: string; statusCode?: unknown; error?: unknown };
  return (
    e.statusCode === '409' ||
    e.statusCode === 409 ||
    e.error === 'Duplicate' ||
    /already exists/i.test(e.message)
  );
}

async function write(
  sb: Awaited<ReturnType<typeof supabase>>,
  {
    id,
    isNew,
    row,
    changesFixed,
    late,
  }: { id: string; isNew: boolean; row: PracticeRow; changesFixed: boolean; late: boolean },
): Promise<void> {
  // 22023: the new video's file landed too long ago to be named (practices_video_arrived: the purge
  // may be taking it), or isn't there; the form sends it again under a new name.
  const videoLate = (code: string) => late && code === '22023';
  if (isNew) {
    const coach = localUserId();
    if (coach === null) throw new LibraryFailed('add (signed out)');
    const res = await sb.from('practices').insert({ ...row, id, coach_id: coach });
    if (!res.error) return;
    if (videoLate(res.error.code)) throw new LibraryFailed('add', 'videoLate');
    if (res.error.code !== '23505') throw new LibraryFailed('add', res.error.code ? null : 'network');
  }
  const res = await sb.from('practices').update(row, { count: 'exact' }).eq('id', id);
  if (res.error)
    throw new LibraryFailed(
      'save',
      // No code: the request never got an answer (offline, or the answer was lost).
      !res.error.code
        ? 'network'
        : videoLate(res.error.code)
          ? 'videoLate'
          : res.error.code === '23514' && changesFixed
            ? 'inUse'
            : null,
    );
  // RLS hides a practice that isn't the coach's: nothing changed is a refusal too.
  if (res.count !== 1) throw new LibraryFailed('save');
}

/** A short-lived link to one of the coach's own recordings, to hear it in the editor. */
export async function recordingUrl(path: string): Promise<string | null> {
  const sb = await supabase();
  const res = await sb.storage.from(AUDIO_BUCKET).createSignedUrl(path, 600);
  return res.error ? null : res.data.signedUrl;
}

/** A short-lived link to one of the coach's own demo videos, to watch it in the editor. */
export async function videoUrl(path: string): Promise<string | null> {
  const sb = await supabase();
  const res = await sb.storage.from(VIDEO_BUCKET).createSignedUrl(path, 600);
  return res.error ? null : res.data.signedUrl;
}

/** A stored demo video's size as Storage recorded it, or null when it can't say. */
export async function videoFacts(path: string): Promise<number | null> {
  const sb = await supabase();
  const res = await sb.storage
    .from(VIDEO_BUCKET)
    .info(path)
    .catch(() => null);
  const size = res && !res.error ? Number(res.data.size) : NaN;
  return Number.isFinite(size) ? size : null;
}

export const VIDEO_SPACE_KEY = ['coach-video-space'] as const;

/**
 * The coach's demo videos against their room (500 MiB), and every bucket together against the
 * 850 MiB past which no new video is taken (DECISIONS 2026-12-29).
 */
export type VideoSpace = { used: number; cap: number; allUsed: number; allCap: number };

async function videoSpace(): Promise<VideoSpace> {
  const sb = await supabase();
  const { data, error } = await sb.rpc('practice_video_space').single<{
    used_bytes: number | string;
    cap_bytes: number | string;
    all_used_bytes: number | string;
    all_cap_bytes: number | string;
  }>();
  if (error) throw new LibraryFailed('read the room for videos');
  return {
    used: Number(data.used_bytes),
    cap: Number(data.cap_bytes),
    allUsed: Number(data.all_used_bytes),
    allCap: Number(data.all_cap_bytes),
  };
}

/** Bytes a new demo video may take: the less of what's left of the room and of the storage. */
export function roomOf(s: VideoSpace): number {
  return Math.min(demoRoom(s.used, s.cap), demoRoom(s.allUsed, s.allCap));
}

/** Bytes left for a new demo video. */
async function videoRoom(): Promise<number> {
  return roomOf(await videoSpace());
}

/** How much of the coach's room for demo videos is used (practice_video_space: a coach at AAL2). */
export function useVideoSpace() {
  return useQuery({ queryKey: VIDEO_SPACE_KEY, queryFn: videoSpace, staleTime: 0, retry: 1 });
}

/** Archives a practice (no new programme can choose it) or brings it back. */
export function useArchivePractice() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ id, archive }: { id: string; archive: boolean }) => {
      const sb = await supabase();
      const res = await sb
        .from('practices')
        .update({ archived_at: archive ? new Date().toISOString() : null }, { count: 'exact' })
        .eq('id', id);
      if (res.error || res.count !== 1) throw new LibraryFailed(archive ? 'archive' : 'restore');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }),
  });
}

/**
 * Deletes a practice no programme has used; one in any programme is refused (23503) and named.
 * A failed or empty answer is checked: if the practice is no longer there (the answer was lost
 * after the delete committed, or another tab deleted it), it is done.
 */
export function useDeletePractice() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({
      id,
      audioPath = null,
      videoPath = null,
    }: {
      id: string;
      audioPath?: string | null;
      videoPath?: string | null;
    }) => {
      const sb = await supabase();
      const res = await sb.from('practices').delete({ count: 'exact' }).eq('id', id);
      if (res.error?.code === '23503') throw new LibraryFailed('delete', 'used');
      if (res.error || res.count !== 1) {
        // Refused, lost on the way back, or nothing deleted: done if the practice is gone.
        const left = await sb.from('practices').select('id').eq('id', id);
        if (left.error || left.data.length > 0) throw new LibraryFailed('delete');
      }
      // Its recording and demo video go with it (best effort, as on a save; the hourly purge
      // removes a video no practice names).
      if (audioPath)
        await sb.storage
          .from(AUDIO_BUCKET)
          .remove([audioPath])
          .catch(() => undefined);
      if (videoPath)
        await sb.storage
          .from(VIDEO_BUCKET)
          .remove([videoPath])
          .catch(() => undefined);
    },
    onSettled: () => {
      // The room is read again in the background: the page never waits for it.
      void queryClient.invalidateQueries({ queryKey: VIDEO_SPACE_KEY });
      return queryClient.invalidateQueries({ queryKey: LIBRARY_KEY });
    },
  });
}
