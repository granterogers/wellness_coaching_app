import './i18n';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { onQueueChange, waitingWrites } from '@/adapters/queue';
import { formatLocale } from '@/i18n';
import {
  MESSAGE_COUNT_FROM,
  MESSAGE_MAX,
  byDay,
  latestUnread,
  messageBody,
  messageLength,
  threadView,
  type ThreadEntry,
  type WaitingMessage,
} from '@/shared/messages';
import type { QueuedWrite } from '@/shared/queue';
import { localDateIn } from '@/shared/time';
import { Button } from '@/ui/Button';
import { UiGlyph } from '@/ui/Glyph';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { useMe } from '../me/data';
import { useRefused } from '../refused';
import { useOffline, waitingForConnection } from '../useOffline';
import { markRead, sendMessage, useThread, type ThreadData } from './data';

const MESSAGE_WRITES = ['message'] as const satisfies readonly QueuedWrite['kind'][];

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * The client's written messages with their coach (DECISIONS 2026-12-30): one thread, oldest first,
 * and a box to write in while coaching is open. A message is saved on the device first and sent
 * when it can be, like a tick; the coach's are marked read once the screen shows them.
 */
export default function Messages() {
  const { t } = useTranslation();
  const query = useThread();
  const offline = useOffline();
  return (
    <main className="client-page messages">
      <Link to="/sessions" className="messages-back">
        <UiGlyph name="chevron" />
        {t('messages.back')}
      </Link>
      <h1 className="font-display text-title">{t('messages.title')}</h1>
      {query.data ? (
        <Thread data={query.data} />
      ) : query.isError ? (
        <ErrorState
          title={t('ui.errorTitle')}
          body={t('ui.screenErrorBody')}
          retryLabel={t('ui.retry')}
          onRetry={() => void query.refetch()}
        />
      ) : waitingForConnection(query, offline) ? (
        <EmptyState title={t('ui.offlineTitle')} body={t('messages.offlineBody')} />
      ) : (
        <Skeleton lines={3} label={t('messages.loading')} />
      )}
    </main>
  );
}

/** The messages waiting on this device for `coachId`, kept current. */
function useWaiting(coachId: string | null): WaitingMessage[] {
  const queue = useSyncExternalStore(onQueueChange, waitingWrites, waitingWrites);
  return useMemo(
    () =>
      queue.flatMap((w) =>
        w.kind === 'message' && w.coachId === coachId ? [{ id: w.id, body: w.body, sentAt: w.sentAt }] : [],
      ),
    [queue, coachId],
  );
}

function Thread({ data }: { data: ThreadData }) {
  const { t, i18n } = useTranslation();
  const waiting = useWaiting(data.coachId);
  const timeZone = useMe().data?.timezone ?? deviceZone();
  const entries = threadView(data.messages, waiting, 'client');
  const lang = formatLocale(i18n.language);
  const end = useRef<HTMLDivElement>(null);
  // The draft, kept here so a refused message can be put back in it.
  const [text, setText] = useState('');
  const [said, setSaid] = useState<string | null>(null);

  // The coach's messages, once the screen shows them, are read: up to the latest one here.
  const upTo = latestUnread(data.messages, 'coach');
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!upTo || !data.coachId) return;
    const coachId = data.coachId;
    const mark = () => {
      if (document.visibilityState !== 'visible' || asked.current === upTo) return;
      asked.current = upTo;
      void markRead(coachId, upTo).finally(() => {
        // Asked again next time it shows, if it didn't take.
        if (asked.current === upTo) asked.current = null;
      });
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => {
      document.removeEventListener('visibilitychange', mark);
    };
  }, [upTo, data.coachId]);

  // Opens on the latest message, and follows each new one.
  const count = entries.length;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [count]);

  // The server refused a message (coaching closed meanwhile): its words go back in the box.
  useRefused(MESSAGE_WRITES, ({ write }) => {
    if (write.kind !== 'message') return;
    // Unless something new is being written there.
    setText((now) => (now.trim() === '' ? write.body : now));
    setSaid(t('messages.refused'));
  });

  // The client's own last message the coach has read says so beneath it.
  const lastMine = entries.findLast((m) => m.sender === 'client');
  const seenId = lastMine && !lastMine.waiting && lastMine.readAt ? lastMine.id : null;

  const formats = useMemo(
    () => ({
      day: new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long', timeZone }),
      dayYear: new Intl.DateTimeFormat(lang, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone,
      }),
      time: new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit', timeZone }),
    }),
    [lang, timeZone],
  );
  const thisYear = localDateIn(new Date(), timeZone).slice(0, 4);
  const dayLabel = (iso: string) => {
    const at = new Date(iso);
    const text = (localDateIn(at, timeZone).startsWith(thisYear) ? formats.day : formats.dayYear).format(at);
    return text.charAt(0).toLocaleUpperCase(lang) + text.slice(1);
  };

  return (
    <>
      <p className="messages-intro">{t('messages.intro')}</p>
      {entries.length === 0 ? (
        <EmptyState title={t('messages.empty')} body={t('messages.emptyBody')} illustration={false} />
      ) : (
        <section className="messages-thread" aria-label={t('messages.thread')}>
          {byDay(entries, timeZone).map(({ day, entries: list }) => (
            <div key={day} className="messages-day">
              <h2 className="messages-date">
                <time dateTime={day}>{dayLabel((list[0] as ThreadEntry).createdAt)}</time>
              </h2>
              <ol className="messages-list">
                {list.map((m) => (
                  <Bubble key={m.id} message={m} time={formats.time} seen={m.id === seenId} />
                ))}
              </ol>
            </div>
          ))}
        </section>
      )}
      <div ref={end} />
      {data.open && data.coachId ? (
        <Compose
          coachId={data.coachId}
          text={text}
          said={said}
          onChange={(next) => {
            setText(next);
            setSaid(null);
          }}
        />
      ) : (
        <p className="messages-intro">{t('messages.closed')}</p>
      )}
    </>
  );
}

function Bubble({ message, time, seen }: { message: ThreadEntry; time: Intl.DateTimeFormat; seen: boolean }) {
  const { t } = useTranslation();
  const mine = message.sender === 'client';
  return (
    <li className="message" data-from={message.sender} data-waiting={message.waiting || undefined}>
      <span className="sr-only">{mine ? t('messages.fromMe') : t('messages.fromCoach')}: </span>
      {message.replyTo && (
        <p className="message-meta">
          {message.replyTo.kind === 'voice' ? t('messages.replyNote') : t('messages.replyReflection')}
        </p>
      )}
      <p className="message-body">{message.body}</p>
      <p className="message-meta">
        {message.waiting ? (
          t('messages.waiting')
        ) : (
          <>
            <time dateTime={message.createdAt}>{time.format(new Date(message.createdAt))}</time>
            {seen && <> · {t('messages.seen')}</>}
          </>
        )}
      </p>
    </li>
  );
}

function Compose({
  coachId,
  text,
  said,
  onChange,
}: {
  coachId: string;
  text: string;
  /** Why the last message came back into the box, if it did. */
  said: string | null;
  onChange: (text: string) => void;
}) {
  const { t } = useTranslation();
  const textId = useId();
  const countId = useId();
  const alertId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const length = messageLength(text);
  const over = length > MESSAGE_MAX;
  const counting = length >= MESSAGE_COUNT_FROM;
  const body = messageBody(text);
  return (
    <form
      className="messages-compose"
      onSubmit={(e) => {
        e.preventDefault();
        if (!body) return;
        sendMessage(coachId, body);
        onChange('');
        input.current?.focus();
      }}
    >
      <label htmlFor={textId} className="field-label">
        {t('messages.newLabel')}
      </label>
      <textarea
        id={textId}
        ref={input}
        className="field-input messages-input"
        rows={3}
        value={text}
        aria-invalid={over ? true : undefined}
        aria-describedby={
          [counting ? countId : '', said ? alertId : ''].filter(Boolean).join(' ') || undefined
        }
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
      {counting &&
        (over ? (
          <>
            <p className="sr-only" role="alert">
              {t('messages.tooLong')}
            </p>
            <p id={countId} className="field-error">
              {t('messages.over', { count: length - MESSAGE_MAX })}
            </p>
          </>
        ) : (
          <p id={countId} className="field-hint">
            {t('messages.left', { count: MESSAGE_MAX - length })}
          </p>
        ))}
      {said && (
        <p id={alertId} className="field-error" role="alert">
          {said}
        </p>
      )}
      <div className="messages-send">
        <Button type="submit" variant="primary" disabled={!body}>
          {t('messages.send')}
        </Button>
      </div>
    </form>
  );
}
