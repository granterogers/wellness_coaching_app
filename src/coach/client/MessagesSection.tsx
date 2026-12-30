import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { formatLocale } from '@/i18n';
import type { LinkStatus } from '@/shared/flags';
import {
  MESSAGE_COUNT_FROM,
  MESSAGE_MAX,
  latestUnread,
  messageBody,
  messageLength,
  type Message,
  type ReplyTarget,
} from '@/shared/messages';
import { Button } from '@/ui/Button';
import { Skeleton } from '@/ui/States';
import { clearReply, markClientMessagesRead, useCoachThread, useReplying, useSendMessage } from './messages';

/**
 * Written messages with a client (DECISIONS 2026-12-30): one thread per coaching link, oldest
 * first, with a box to reply while coaching is open; an ended link's are read-only, within its
 * window. Correspondence, not health data: withdrawn consent doesn't hide them. The client's
 * messages are marked read once the thread is on screen.
 */
export function MessagesSection({
  clientId,
  status,
  name,
  timeZone,
}: {
  clientId: string;
  status: LinkStatus;
  name: string;
  /** The client's own zone: times are shown in it, as in What they shared. */
  timeZone: string;
}) {
  const { t, i18n } = useTranslation();
  const first = name.split(/\s+/)[0] || name;
  const titleId = useId();
  const open = status === 'invited' || status === 'active' || status === 'paused';
  const thread = useCoachThread(clientId);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const locale = formatLocale(i18n.language);
  const messages = thread.data ?? [];

  // Read once on screen (and the tab in front): up to the latest of theirs shown.
  const upTo = latestUnread(messages, 'client');
  const asked = useRef<string | null>(null);
  useEffect(() => {
    const el = list.current;
    if (!upTo || !el) return;
    let onScreen = typeof IntersectionObserver === 'undefined';
    const mark = () => {
      if (!onScreen || document.visibilityState !== 'visible' || asked.current === upTo) return;
      asked.current = upTo;
      void markClientMessagesRead(clientId, upTo).then((ok) => {
        if (!ok && asked.current === upTo) asked.current = null;
      });
    };
    const seen =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            onScreen = entries.some((e) => e.isIntersecting);
            mark();
          });
    seen?.observe(el);
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => {
      seen?.disconnect();
      document.removeEventListener('visibilitychange', mark);
    };
  }, [upTo, clientId]);

  // The latest message is in view in the thread's own scroll.
  const count = messages.length;
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);

  // Whether the client has read the coach's messages isn't shown: no pressure on the client.

  return (
    <section className="client-section client-messages" aria-labelledby={titleId}>
      <h2 id={titleId} ref={heading} tabIndex={-1} className="client-label">
        {t('coach.messages.title')}
      </h2>
      <p className="client-sub">
        {open ? t('coach.messages.sub', { name: first }) : t('coach.messages.readOnly', { name: first })}
      </p>
      <p className="client-sub">{t('coach.client.feedZone', { zone: timeZone })}</p>
      {thread.isPending ? (
        <Skeleton lines={2} label={t('coach.messages.loading')} />
      ) : thread.isError ? (
        <div className="client-points-error">
          <p className="client-sub">{t('coach.messages.loadFailed')}</p>
          <Button
            variant="quiet"
            onClick={() =>
              void thread.refetch().then((r) => {
                if (r.isSuccess) heading.current?.focus();
              })
            }
          >
            {t('coach.retry')}
          </Button>
        </div>
      ) : (
        // A log: a screen reader reads out each new message as it arrives (keys stay put).
        <div role="log" aria-labelledby={titleId}>
          {messages.length === 0 ? (
            <p className="client-sub">{t('coach.messages.empty')}</p>
          ) : (
            <ol
              ref={list}
              className="client-messages-list"
              // Scrolls on its own: focusable so a keyboard can scroll it too.
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrolling region needs to take focus
              tabIndex={0}
              aria-label={t('coach.messages.listLabel', { name })}
            >
              {messages.map((m) => (
                <CoachBubble key={m.id} message={m} name={name} locale={locale} timeZone={timeZone} />
              ))}
            </ol>
          )}
        </div>
      )}
      {open && <Reply clientId={clientId} name={name} locale={locale} timeZone={timeZone} />}
    </section>
  );
}

/** When a note was recorded, in the client's zone: "Tue 15 Dec 20:10". */
export function noteWhen(at: string, locale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(new Date(at));
}

/** What a coach's message answers, named: the kind of note and when, where the coach can see it. */
function aboutLabel(t: TFunction, target: ReplyTarget, locale: string, timeZone: string): string {
  if (target.kind === 'reflection') return t('coach.messages.aboutReflection');
  if (target.at === undefined) return t('coach.messages.aboutNote');
  const when = noteWhen(target.at, locale, timeZone);
  return target.video
    ? t('coach.messages.aboutVideoAt', { when })
    : t('coach.messages.aboutVoiceAt', { when });
}

function CoachBubble({
  message: m,
  name,
  locale,
  timeZone,
}: {
  message: Message;
  name: string;
  locale: string;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const at = new Date(m.createdAt);
  const year = (d: Date) => new Intl.DateTimeFormat('en', { year: 'numeric', timeZone }).format(d);
  const day = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: year(at) === year(new Date()) ? undefined : 'numeric',
    timeZone,
  }).format(at);
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(at);
  return (
    <li className="client-message" data-from={m.sender}>
      <p className="client-message-head">
        <span className="client-message-who">{m.sender === 'coach' ? t('coach.messages.you') : name}</span>{' '}
        <time dateTime={m.createdAt} className="client-message-time">
          {day} <span className="roster-data">{time}</span>
        </time>
        {m.sender === 'client' && m.readAt === null && (
          <span className="client-message-new"> · {t('coach.messages.new')}</span>
        )}
      </p>
      {m.replyTo && <p className="client-message-about">{aboutLabel(t, m.replyTo, locale, timeZone)}</p>}
      <p className="client-message-body">{m.body}</p>
    </li>
  );
}

function Reply({
  clientId,
  name,
  locale,
  timeZone,
}: {
  clientId: string;
  name: string;
  locale: string;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const textId = useId();
  const countId = useId();
  const aboutId = useId();
  const send = useSendMessage(clientId);
  const replying = useReplying(clientId);
  const [text, setText] = useState('');
  // The last message sent, said politely once it has gone.
  const [sent, setSent] = useState(false);
  // One write id per draft: kept while the coach retries the same text, new once it changes.
  const [writeId, setWriteId] = useState(() => crypto.randomUUID());
  const input = useRef<HTMLTextAreaElement>(null);
  // "Reply" pressed on a note or reflection in the feed: the box comes into view, ready to write.
  const chosenAt = replying?.at;
  useEffect(() => {
    if (chosenAt === undefined) return;
    input.current?.scrollIntoView({ block: 'center' });
    input.current?.focus({ preventScroll: true });
  }, [chosenAt]);
  // Leaving the client's page puts the reply aside.
  useEffect(
    () => () => {
      clearReply();
    },
    [clientId],
  );
  const length = messageLength(text);
  const over = length > MESSAGE_MAX;
  const counting = length >= MESSAGE_COUNT_FROM;
  const body = messageBody(text);
  const described = [replying ? aboutId : '', counting ? countId : ''].filter(Boolean).join(' ');
  return (
    <form
      className="client-notes-form client-messages-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!body) return;
        send.mutate(
          { body, writeId, replyTo: replying?.target ?? null },
          {
            onSuccess: () => {
              setText('');
              setSent(true);
              setWriteId(crypto.randomUUID());
              clearReply();
            },
            onSettled: () => {
              input.current?.focus();
            },
          },
        );
      }}
    >
      {replying && (
        <div className="client-messages-replying">
          <span id={aboutId}>{replyingLabel(t, replying.target, locale, timeZone)}</span>
          <Button
            variant="quiet"
            onClick={() => {
              clearReply();
              input.current?.focus();
            }}
          >
            {t('coach.messages.cancelReply')}
          </Button>
        </div>
      )}
      {/* The label right over the box. */}
      <label htmlFor={textId} className="field-label client-notes-label">
        {t('coach.messages.newLabel', { name })}
      </label>
      <textarea
        id={textId}
        ref={input}
        className="field-input client-notes-input"
        rows={3}
        value={text}
        aria-invalid={over ? true : undefined}
        aria-describedby={described || undefined}
        readOnly={send.isPending}
        onChange={(e) => {
          setText(e.target.value);
          setSent(false);
          setWriteId(crypto.randomUUID());
          send.reset();
        }}
      />
      {counting &&
        (over ? (
          <>
            <p className="sr-only" role="alert">
              {t('coach.messages.tooLong')}
            </p>
            <p id={countId} className="field-error">
              {t('coach.messages.over', { count: length - MESSAGE_MAX })}
            </p>
          </>
        ) : (
          <p id={countId} className="field-hint">
            {t('coach.messages.left', { count: MESSAGE_MAX - length })}
          </p>
        ))}
      <p className="sr-only" role="status">
        {sent ? t('coach.messages.sent') : ''}
      </p>
      <div className="client-notes-actions">
        <Button type="submit" variant="secondary" loading={send.isPending} disabled={!body}>
          {t('coach.messages.send')}
        </Button>
        {send.isError && (
          <span role="alert" className="client-points-alert">
            {t('coach.messages.sendFailed')}
          </span>
        )}
      </div>
    </form>
  );
}

/** What the reply being written answers, named: the kind of note and when. */
function replyingLabel(t: TFunction, target: ReplyTarget, locale: string, timeZone: string): string {
  if (target.kind === 'reflection') return t('coach.messages.replyingReflection');
  if (target.at === undefined) return t('coach.messages.replyingNote');
  const when = noteWhen(target.at, locale, timeZone);
  return target.video
    ? t('coach.messages.replyingVideo', { when })
    : t('coach.messages.replyingVoice', { when });
}
