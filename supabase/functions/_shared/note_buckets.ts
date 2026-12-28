// The buckets that hold a client's own recordings, each file in their `{client id}/` folder: voice
// notes, and video notes in their own bucket (DECISIONS 2026-12-28). Deleting an account removes
// both folders first.
export const NOTE_BUCKETS = ['voice-notes', 'video-notes'] as const;
export type NoteBucket = (typeof NOTE_BUCKETS)[number];
