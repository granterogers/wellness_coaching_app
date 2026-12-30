import './i18n';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Ref,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { onQueueChange, waitingWrites } from '@/adapters/queue';
import { formatLocale } from '@/i18n';
import {
  MESSAGE_COUNT_FROM,
  MESSAGE_MAX,
  byDay,
  entryKey,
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
import { useEveryRefused } from '../refused';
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

/** Keys that scroll the page when focus isn't in a field: the client moving it themselves. */
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'INPUT');

/** The messages waiting on this device for `coachId`, kept current. */
function useWaiting(coachId: string | null): WaitingMessage[] {
  const queue = useSyncExternalStore(onQueueChange, waitingWrites, waitingWrites);
  return useMemo(
    () =>
      queue.flatMap((w) =>
        w.kind === 'message' && w.coachId === coachId
          ? [{ id: w.id, body: w.body, sentAt: w.sentAt, tried: w.tried === true }]
          : [],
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
  const offline = useOffline();
  const end = useRef<HTMLDivElement>(null);
  const compose = useRef<HTMLFormElement>(null);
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

  // Opens on the latest message, and follows each new one, with the box in view above the tab bar
  // (the page's scroll padding keeps what is scrolled to clear of it).
  const count = entries.length;
  // It stays there, whatever moves the page under it (fonts arriving, a message's row landing or
  // changing, an entrance ending, WebKit pulling the scroll back), until the client scrolls the page
  // themselves: a wheel, a finger moving, a scrolling key outside the box, the page's own
  // scrollbar, or focus moving out of the box. Tapping Send or the box never lets go. Each new
  // message holds it again.
  useLayoutEffect(() => {
    const toEnd = () => (compose.current ?? end.current)?.scrollIntoView({ block: 'end' });
    toEnd();
    const page = end.current?.closest('main');
    if (!page) return;
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(toEnd);
    watch?.observe(page);
    watch?.observe(document.documentElement);
    if (compose.current) watch?.observe(compose.current);
    const passive = { capture: true, passive: true } as const;
    const release = () => {
      watch?.disconnect();
      removeEventListener('scroll', toEnd, passive);
      document.removeEventListener('animationend', toEnd, passive);
      removeEventListener('wheel', release, passive);
      removeEventListener('touchmove', release, passive);
      removeEventListener('keydown', onKey, passive);
      removeEventListener('pointerdown', onPointer, passive);
      document.removeEventListener('focusin', onFocus, passive);
    };
    const onKey = (e: KeyboardEvent) => {
      if (SCROLL_KEYS.has(e.key) && !isEditable(e.target)) release();
    };
    // A press on the page's own scrollbar lands on the root element.
    const onPointer = (e: PointerEvent) => {
      if (e.target === document.documentElement) release();
    };
    addEventListener('scroll', toEnd, passive);
    // An entrance moves things by `translate`, which no resize reports: follow it once it ends.
    document.addEventListener('animationend', toEnd, passive);
    addEventListener('wheel', release, passive);
    addEventListener('touchmove', release, passive);
    addEventListener('keydown', onKey, passive);
    addEventListener('pointerdown', onPointer, passive);
    // Focus moving elsewhere (Tab to the back link, say) scrolls to it: that's theirs to keep.
    const onFocus = (e: FocusEvent) => {
      if (!(e.target instanceof Node && compose.current?.contains(e.target))) release();
    };
    document.addEventListener('focusin', onFocus, passive);
    return release;
  }, [count]);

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
      noteDay: new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short', timeZone }),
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
      {entries.length === 0 && <EmptyState title={t('messages.empty')} body={t('messages.emptyBody')} />}
      {/* A log: a screen reader reads out each message as it arrives (keys stay put, so only new ones). */}
      <div role="log" className="messages-thread" aria-label={t('messages.thread')}>
        {byDay(entries, timeZone).map(({ day, entries: list }) => (
          <div key={day} className="messages-day">
            <h2 className="messages-date">
              <time dateTime={day}>{dayLabel((list[0] as ThreadEntry).createdAt)}</time>
            </h2>
            <ol className="messages-list">
              {list.map((m) => (
                <Bubble
                  key={entryKey(m)}
                  message={m}
                  time={formats.time}
                  noteDay={formats.noteDay}
                  seen={m.id === seenId}
                  offline={offline}
                />
              ))}
            </ol>
          </div>
        ))}
      </div>
      <div ref={end} />
      {data.coachId && (
        <Compose
          ref={compose}
          coachId={data.coachId}
          text={text}
          said={said}
          onChange={(next) => {
            setText(next);
            setSaid(null);
          }}
          onRefused={(bodies) => {
            // Every refused message goes back in the box, after whatever is being written there.
            setText((now) => [now.trimEnd(), ...bodies].filter((part) => part.trim() !== '').join('\n\n'));
            setSaid(t('messages.refused', { count: bodies.length }));
          }}
        />
      )}
    </>
  );
}

function Bubble({
  message,
  time,
  noteDay,
  seen,
  offline,
}: {
  message: ThreadEntry;
  time: Intl.DateTimeFormat;
  noteDay: Intl.DateTimeFormat;
  seen: boolean;
  offline: boolean;
}) {
  const { t } = useTranslation();
  const mine = message.sender === 'client';
  const about = message.replyTo;
  return (
    <li className="message" data-from={message.sender} data-waiting={message.waiting || undefined}>
      <span className="sr-only">{mine ? t('messages.fromMe') : t('messages.fromCoach')}: </span>
      {about && (
        <p className="message-meta">
          {about.kind === 'reflection'
            ? t('messages.replyReflection')
            : about.at === undefined
              ? t('messages.replyNote')
              : t(about.video ? 'messages.replyVideoFrom' : 'messages.replyVoiceFrom', {
                  day: noteDay.format(new Date(about.at)),
                })}
        </p>
      )}
      <p className="message-body">{message.body}</p>
      <p className="message-meta">
        {message.waiting ? (
          // On its way while online; kept on the device only offline, or once a try didn't go through.
          offline || message.tried ? (
            t('messages.waiting')
          ) : (
            t('messages.sending')
          )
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
  ref,
  coachId,
  text,
  said,
  onChange,
  onRefused,
}: {
  ref: Ref<HTMLFormElement>;
  coachId: string;
  text: string;
  /** Why the last message came back into the box, if it did. */
  said: string | null;
  onChange: (text: string) => void;
  /** The words of messages the server refused, oldest first, to put back in the box. */
  onRefused: (bodies: string[]) => void;
}) {
  const { t } = useTranslation();
  const textId = useId();
  const countId = useId();
  const alertId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  // What happened to the last message sent, said politely: sent, or kept here until online.
  const [status, setStatus] = useState('');
  // The server refused a message (coaching closed meanwhile): its words go back in the box. Taken
  // only here, where there is a box; otherwise they wait for this page load.
  useEveryRefused(MESSAGE_WRITES, (refused) => {
    const bodies = refused.flatMap(({ write }) => (write.kind === 'message' ? [write.body] : []));
    if (bodies.length > 0) onRefused(bodies);
  });
  const length = messageLength(text);
  const over = length > MESSAGE_MAX;
  const counting = length >= MESSAGE_COUNT_FROM;
  const body = messageBody(text);
  return (
    <form
      ref={ref}
      className="messages-compose"
      onSubmit={(e) => {
        e.preventDefault();
        if (!body) return;
        sendMessage(coachId, body);
        onChange('');
        setStatus(navigator.onLine ? t('messages.sent') : t('messages.savedHere'));
        input.current?.focus({ preventScroll: true });
        input.current?.closest('form')?.scrollIntoView({ block: 'nearest' });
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
          setStatus('');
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
      <p className="sr-only" role="status">
        {status}
      </p>
      <div className="messages-send">
        <Button type="submit" variant="primary" disabled={!body}>
          {t('messages.send')}
        </Button>
      </div>
    </form>
  );
}
