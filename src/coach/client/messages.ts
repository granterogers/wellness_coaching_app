import { useSyncExternalStore } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import {
  NOTE_EMBED,
  markedRead,
  messageFromRow,
  type Message,
  type MessageRow,
  type ReplyTarget,
} from '@/shared/messages';

/** The latest messages the section shows (older ones are in the client's export). */
export const THREAD_LIMIT = 300;

class MessagesFailed extends Error {
  constructor(what: string) {
    super(`Coach messages: couldn't ${what}`);
    this.name = 'MessagesFailed';
  }
}

// Under the ['coach'] key, so the roster's pulses (a message written, read) refresh the thread.
const threadKey = (clientId: string) => ['coach', 'messages', clientId] as const;

/** The coach's thread with a client (RLS: their own, within an ended link's window), oldest first. */
export function useCoachThread(clientId: string) {
  return useQuery({
    queryKey: threadKey(clientId),
    queryFn: async (): Promise<Message[]> => {
      const sb = await supabase();
      const res = await sb
        .from('messages')
        .select(
          `id, sender, body, created_at, read_at, client_generated_id, reply_to_voice_note, reply_to_reflection, ${NOTE_EMBED}`,
        )
        .eq('client_id', clientId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(THREAD_LIMIT)
        .overrideTypes<MessageRow[], { merge: false }>();
      if (res.error) throw new MessagesFailed('load');
      return [...res.data].reverse().flatMap((r) => {
        const m = messageFromRow(r);
        return m ? [m] : [];
      });
    },
    networkMode: 'online',
    staleTime: 0,
  });
}

/**
 * Sends a message in the coach's own name (RLS: theirs, at AAL2, while coaching is open; the guard
 * checks what it answers is the client's and the coach may read it). Nothing is queued: offline it
 * fails at once, so a message shown is a message sent. `writeId` stays the same while the coach
 * retries the same text, so a send whose answer was lost lands once (a duplicate key means sent).
 */
export function useSendMessage(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (m: { body: string; writeId: string; replyTo: ReplyTarget | null }) => {
      const sb = await supabase();
      const { data } = await sb.auth.getSession();
      const me = data.session?.user.id;
      if (!me) throw new MessagesFailed('send (signed out)');
      const { error } = await sb.from('messages').insert({
        coach_id: me,
        client_id: clientId,
        sender: 'coach',
        client_generated_id: m.writeId,
        body: m.body,
        ...(m.replyTo?.kind === 'voice' ? { reply_to_voice_note: m.replyTo.id } : {}),
        ...(m.replyTo?.kind === 'reflection' ? { reply_to_reflection: m.replyTo.id } : {}),
      });
      if (error && error.code !== '23505') throw new MessagesFailed('send');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: threadKey(clientId) }),
  });
}

/**
 * Marks the client's messages up to `upTo` read (an RPC: the column isn't the coach's to write), and
 * shows them read here at once. The roster's count and flag follow on the pulse the change sends
 * (nothing is refetched from here: the client's page shouldn't reload under the coach for it).
 */
export async function markClientMessagesRead(clientId: string, upTo: string): Promise<boolean> {
  const sb = await supabase();
  const { error } = await sb.rpc('mark_messages_read', { other: clientId, up_to: upTo });
  if (error) return false;
  const at = new Date().toISOString();
  queryClient.setQueryData<Message[]>(
    threadKey(clientId),
    (old) => old && markedRead(old, 'client', upTo, at),
  );
  return true;
}

/**
 * What the coach chose to answer from the feed ("Reply" on a recorded note or a reflection), per
 * client, until it is sent or put aside. The feed sets it; the messages section shows it and sends
 * it with the next message.
 */
let replying: { clientId: string; target: ReplyTarget; at: number } | null = null;
const listeners = new Set<() => void>();

export function startReply(clientId: string, target: ReplyTarget): void {
  replying = { clientId, target, at: Date.now() };
  for (const l of listeners) l();
}

export function clearReply(): void {
  replying = null;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const current = () => replying;

/** The reply chosen for this client, if any (and when, so choosing the same one again still moves focus). */
export function useReplying(clientId: string): { target: ReplyTarget; at: number } | null {
  const r = useSyncExternalStore(subscribe, current, current);
  return r?.clientId === clientId ? r : null;
}
