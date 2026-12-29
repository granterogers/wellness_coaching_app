// The buckets that hold a client's own recordings, each file in their `{client id}/` folder: voice
// notes, and video notes in their own bucket (DECISIONS 2026-12-28).
export const NOTE_BUCKETS = ['voice-notes', 'video-notes'] as const;
export type NoteBucket = (typeof NOTE_BUCKETS)[number];

// Every bucket that holds a person's own files in their `{id}/` folder: the two note buckets and
// their profile photo (DECISIONS 2026-12-29). Deleting an account empties all three first, and the
// purge removes from any of them a file nothing names.
export const PERSON_BUCKETS = [...NOTE_BUCKETS, 'profile-photos'] as const;
export type PersonBucket = (typeof PERSON_BUCKETS)[number];
