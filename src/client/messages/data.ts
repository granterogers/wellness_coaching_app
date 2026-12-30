import { useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { addWrite, onSent } from '@/adapters/queue';
import { supabase } from '@/adapters/supabase';
import { sendWrite } from '@/adapters/sync';
import { queryClient } from '@/app/queryClient';
import { markedRead, messageFromRow, type Message, type MessageRow } from '@/shared/messages';
import type { QueuedWrite } from '@/shared/queue';
import { unreadKey } from '../coaching/data';

/** The latest messages the screen shows (older ones are in Download my data). */
export const THREAD_LIMIT = 300;
/** How often an open thread asks for new messages while the screen is showing. */
export const THREAD_REFRESH_MS = 20_000;

const OPEN = new Set(['invited', 'active', 'paused']);

export interface ThreadData {
  /** The coach of the client's open coaching (else their latest link's), null with none. */
  coachId: string | null;
  /** Coaching is open: the client may write. */
  open: boolean;
  /** That thread, oldest first. */
  messages: Message[];
}

class LoadFailed extends Error {
  constructor(what: string) {
    super(`Messages: couldn't ${what}`);
    this.name = 'LoadFailed';
  }
}

const threadKey = (userId: string | null) => ['client', userId, 'messages'];

/** The client's own links and messages (RLS: theirs alone, while the link isn't a withdrawn invite). */
async function loadThread(userId: string): Promise<ThreadData> {
  const sb = await supabase();
  const [links, rows] = await Promise.all([
    sb
      .from('coach_clients')
      .select('coach_id, status')
      .eq('client_id', userId)
      .overrideTypes<{ coach_id: string; status: string }[], { merge: false }>(),
    sb
      .from('messages')
      .select(
        'id, coach_id, sender, body, created_at, read_at, client_generated_id, reply_to_voice_note, reply_to_reflection',
      )
      .eq('client_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(THREAD_LIMIT)
      .overrideTypes<(MessageRow & { coach_id: string })[], { merge: false }>(),
  ]);
  if (links.error) throw new LoadFailed('load links');
  if (rows.error) throw new LoadFailed('load messages');
  const list = Array.isArray(links.data) ? links.data : [];
  const open = list.find((l) => OPEN.has(l.status));
  const coachId = open?.coach_id ?? list.find((l) => l.status === 'ended')?.coach_id ?? null;
  const messages = (Array.isArray(rows.data) ? rows.data : [])
    .filter((r) => r.coach_id === coachId)
    .reverse()
    .flatMap((r) => {
      const m = messageFromRow(r);
      return m ? [m] : [];
    });
  return { coachId, open: open !== undefined, messages };
}

/** The thread, kept on the device (a client key), and asked for again while the screen shows. */
export function useThread() {
  const userId = localUserId();
  return useQuery({
    queryKey: threadKey(userId),
    queryFn: () => {
      if (!userId) throw new LoadFailed('load (signed out)');
      return loadThread(userId);
    },
    enabled: userId !== null,
    refetchInterval: THREAD_REFRESH_MS,
  });
}

/** Saves a message on this device and sends it when it can (the offline queue). */
export function sendMessage(coachId: string, body: string): void {
  const write: QueuedWrite = {
    kind: 'message',
    id: crypto.randomUUID(),
    coachId,
    body,
    sentAt: new Date().toISOString(),
  };
  void addWrite(write, sendWrite);
}

// A message the server took leaves the queue: read the thread again, so it shows as the server's.
onSent(async (write, userId) => {
  if (write.kind !== 'message') return;
  await queryClient.invalidateQueries({ queryKey: threadKey(userId) });
});

/**
 * Marks the coach's messages up to `upTo` read (an RPC: the client can't write the column), then
 * shows them read here and clears the tab's dot. A failure changes nothing: the next look tries again.
 */
export async function markRead(coachId: string, upTo: string): Promise<void> {
  const userId = localUserId();
  const sb = await supabase();
  const { error } = await sb.rpc('mark_messages_read', { other: coachId, up_to: upTo });
  if (error || localUserId() !== userId) return;
  const at = new Date().toISOString();
  queryClient.setQueryData<ThreadData>(
    threadKey(userId),
    (data) => data && { ...data, messages: markedRead(data.messages, 'coach', upTo, at) },
  );
  queryClient.setQueryData<number>(unreadKey(), 0);
}
