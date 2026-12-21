import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocale } from '@/i18n';
import type { LinkStatus } from '@/shared/flags';
import { addDays } from '@/shared/time';
import {
  SESSION_MINUTES,
  awaitsCompletion,
  checkDraft,
  editable,
  pastSessions,
  upcomingSessions,
  wallClockIn,
  type DraftProblem,
  type SessionDraft,
} from '@/shared/sessions';
import { Button } from '@/ui/Button';
import { Skeleton } from '@/ui/States';
import { TextField } from '@/ui/TextField';
import {
  SESSION_NOTE_MAX,
  SessionWriteFailed,
  useAddSession,
  useChangeSession,
  useClientSessions,
  useSaveSessionNote,
  type CoachSession,
} from './sessions';

/** Past sessions shown before "Show earlier". */
const PAST_SHOWN = 5;

const coachZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The time now, moved on every minute, so a session that starts or ends changes list on its own. */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

/** What the section said last, with a count so the same words said again are announced again. */
type Said = { text: string; n: number };

/**
 * The client's sessions (brief §10, §11): still to come, then past, each with the coach's private
 * note. While coaching is open the coach adds sessions by hand, moves or cancels them, and marks one
 * that has started completed; a Calendly booking changes in Calendly. Times are the coach's own
 * (this device's zone), with the client's beside them when theirs differs.
 */
export function SessionsSection({
  clientId,
  status,
  name,
  clientTimeZone,
}: {
  clientId: string;
  status: LinkStatus;
  name: string;
  clientTimeZone: string;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const open = status === 'invited' || status === 'active' || status === 'paused';
  const sessions = useClientSessions(clientId);
  const [adding, setAdding] = useState(false);
  const [said, setSaidState] = useState<Said>({ text: '', n: 0 });
  // An item that has moved list is rebuilt there (its buttons gone), so focus goes to the heading.
  const say = (text: string, refocus = false) => {
    setSaidState((x) => ({ text, n: x.n + 1 }));
    if (refocus) heading.current?.focus();
  };
  const [showAll, setShowAll] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  // Focus goes back to "Add a session" once the form it opened has closed (not on first render).
  const closed = useRef(false);
  useEffect(() => {
    if (closed.current && !adding) addButton.current?.focus();
  }, [adding]);
  const minute = useMinute();
  // While a form or question is open, the lists hold still: an item that moved list would be
  // rebuilt there, losing what was typed. They catch up once it closes.
  const editing = useRef(new Set<string>());
  const [held, setHeld] = useState<Date | null>(null);
  const minuteNow = useRef(minute);
  useEffect(() => {
    minuteNow.current = minute;
  }, [minute]);
  const onEditing = useCallback((id: string, on: boolean) => {
    const was = editing.current.size;
    if (on) editing.current.add(id);
    else editing.current.delete(id);
    if (was === 0 && editing.current.size > 0) setHeld(minuteNow.current);
    else if (was > 0 && editing.current.size === 0) setHeld(null);
  }, []);
  const now = held ?? minute;
  const zone = coachZone();
  const upcoming = sessions.data ? upcomingSessions(sessions.data, now) : [];
  const past = sessions.data ? pastSessions(sessions.data, now) : [];
  const shownPast = showAll ? past : past.slice(0, PAST_SHOWN);
  const item = (s: CoachSession) => (
    <SessionItem
      key={s.id}
      session={s}
      clientId={clientId}
      open={open}
      name={name}
      zone={zone}
      clientTimeZone={clientTimeZone}
      now={now}
      onSaid={say}
      onEditing={onEditing}
    />
  );
  return (
    <section className="client-section client-sessions" aria-labelledby={titleId}>
      <h2 id={titleId} ref={heading} tabIndex={-1} className="client-label">
        {t('coach.sessions.title')}
      </h2>
      <p className="client-sub">{open ? t('coach.sessions.intro') : t('coach.sessions.readOnly')}</p>
      <p role="status" className="client-sessions-said">
        {said.text && <span key={said.n}>{said.text}</span>}
      </p>
      {open &&
        (adding ? (
          <SessionForm
            clientId={clientId}
            session={null}
            name={name}
            zone={zone}
            clientTimeZone={clientTimeZone}
            onDone={(done) => {
              closed.current = true;
              setAdding(false);
              if (done) say(t('coach.sessions.added'));
            }}
          />
        ) : (
          <Button
            ref={addButton}
            variant="secondary"
            className="client-sessions-add"
            onClick={() => {
              setSaidState((x) => ({ text: '', n: x.n }));
              setAdding(true);
            }}
          >
            {t('coach.sessions.add')}
          </Button>
        ))}
      {sessions.isPending ? (
        <Skeleton lines={2} label={t('coach.sessions.loading')} />
      ) : sessions.isError ? (
        <div className="client-points-error">
          <p className="client-sub">{t('coach.sessions.loadFailed')}</p>
          <Button
            variant="quiet"
            onClick={() =>
              void sessions.refetch().then((r) => {
                if (r.isSuccess) heading.current?.focus();
              })
            }
          >
            {t('coach.retry')}
          </Button>
        </div>
      ) : (
        <>
          {(open || upcoming.length > 0) && (
            <h3 className="client-sessions-group">{t('coach.sessions.upcoming')}</h3>
          )}
          {upcoming.length > 0 ? (
            <ul className="client-sessions-list">{upcoming.map(item)}</ul>
          ) : (
            open && <p className="client-sub">{t('coach.sessions.noneUpcoming')}</p>
          )}
          {past.length > 0 && (
            <>
              <h3 className="client-sessions-group">{t('coach.sessions.past')}</h3>
              <ul className="client-sessions-list">{shownPast.map(item)}</ul>
              {!showAll && past.length > PAST_SHOWN && (
                <Button
                  variant="quiet"
                  className="client-sessions-more"
                  onClick={() => {
                    setShowAll(true);
                  }}
                >
                  {t('coach.sessions.showEarlier', { count: past.length - PAST_SHOWN })}
                </Button>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

function useTimes(zone: string, clientTimeZone: string) {
  const { i18n } = useTranslation();
  const locale = formatLocale(i18n.language);
  return useMemo(() => timesIn(locale, zone, clientTimeZone), [locale, zone, clientTimeZone]);
}

function timesIn(locale: string, zone: string, clientTimeZone: string) {
  const day = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: zone,
  });
  const dayYear = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: zone,
  });
  const time = (z: string) =>
    new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: z });
  const mine = time(zone);
  const theirs = time(clientTimeZone);
  const theirDay = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: clientTimeZone });
  return {
    /** "Tue 22 Dec" (with the year when it isn't this year). */
    day: (at: Date) =>
      (wallClockIn(at, zone).date.slice(0, 4) === wallClockIn(new Date(), zone).date.slice(0, 4)
        ? day
        : dayYear
      ).format(at),
    time: (at: Date) => mine.format(at),
    /** The client's time, with their weekday when it isn't the coach's day; null in the same zone. */
    theirs: (at: Date) => {
      if (zoneShift(at, zone, clientTimeZone) === 0) return null;
      const sameDay = wallClockIn(at, zone).date === wallClockIn(at, clientTimeZone).date;
      return sameDay ? theirs.format(at) : `${theirDay.format(at)} ${theirs.format(at)}`;
    },
  };
}

const zoneShift = (at: Date, a: string, b: string) => {
  const x = wallClockIn(at, a);
  const y = wallClockIn(at, b);
  return x.date === y.date && x.time === y.time ? 0 : 1;
};

function SessionItem({
  session: s,
  clientId,
  open,
  name,
  zone,
  clientTimeZone,
  now,
  onSaid,
  onEditing,
}: {
  session: CoachSession;
  clientId: string;
  open: boolean;
  name: string;
  zone: string;
  clientTimeZone: string;
  now: Date;
  onSaid: (text: string, refocus?: boolean) => void;
  onEditing: (id: string, on: boolean) => void;
}) {
  const { t } = useTranslation();
  const times = useTimes(zone, clientTimeZone);
  const change = useChangeSession(clientId);
  const [mode, setMode] = useState<'view' | 'move' | 'cancel' | 'note'>('view');
  const timeId = useId();
  const moveButton = useRef<HTMLButtonElement>(null);
  const noteButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  // Focus follows each swap: into the question, back to the button that opened a form.
  // After a cancel the Cancel button is gone, so focus lands on the note button beside it.
  const last = useRef<'view' | 'move' | 'cancel' | 'note'>('view');
  useEffect(() => {
    const from = last.current;
    last.current = mode;
    if (mode === 'cancel') keepButton.current?.focus();
    else if (mode === 'view' && from === 'move') moveButton.current?.focus();
    else if (mode === 'view' && from === 'note') noteButton.current?.focus();
    else if (mode === 'view' && from === 'cancel') (cancelButton.current ?? noteButton.current)?.focus();
  }, [mode]);
  // Tells the section while a form or question is open here (and that it closed, if this goes).
  const editingNow = mode !== 'view';
  useEffect(() => {
    onEditing(s.id, editingNow);
    return () => {
      onEditing(s.id, false);
    };
  }, [onEditing, s.id, editingNow]);
  // Whether this item is still on the page once a write has settled (it may have moved list).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const starts = new Date(s.startsAt);
  const ends = new Date(s.endsAt);
  const upcoming = s.status === 'scheduled' && ends.getTime() > now.getTime();
  const theirs = times.theirs(starts);
  const state =
    s.status === 'cancelled'
      ? t('coach.sessions.cancelled')
      : s.status === 'completed'
        ? t('coach.sessions.completed')
        : awaitsCompletion(s, now) && !upcoming
          ? t('coach.sessions.notMarked')
          : starts.getTime() <= now.getTime()
            ? t('coach.sessions.underWay')
            : null;
  const failed =
    change.error instanceof SessionWriteFailed ? change.error.reason : change.isError ? 'network' : null;
  return (
    <li className="client-session">
      <p id={timeId} className="client-session-time">
        <span>{times.day(starts)}</span>{' '}
        <span className="roster-data">
          {times.time(starts)}–{times.time(ends)}
        </span>
        {theirs && (
          <span className="client-session-theirs">
            {' '}
            {t('coach.sessions.theirTime', { name, time: theirs })}
          </span>
        )}
      </p>
      {(state ?? s.source === 'calendly') && (
        <p className="client-session-meta">
          {[state, s.source === 'calendly' ? t('coach.sessions.calendly') : null].filter(Boolean).join(' · ')}
        </p>
      )}
      {upcoming && s.meetingUrl && (
        <p className="client-session-meta">
          <a href={s.meetingUrl} target="_blank" rel="noopener noreferrer" aria-describedby={timeId}>
            {t('coach.sessions.join')}
          </a>
        </p>
      )}
      {mode === 'move' ? (
        <SessionForm
          clientId={clientId}
          session={s}
          name={name}
          zone={zone}
          clientTimeZone={clientTimeZone}
          onDone={(done) => {
            setMode('view');
            if (done) onSaid(t('coach.sessions.moved'));
          }}
        />
      ) : mode === 'note' ? (
        <NoteForm
          clientId={clientId}
          session={s}
          onDone={(said) => {
            setMode('view');
            if (said) onSaid(said);
          }}
        />
      ) : mode === 'cancel' ? (
        <div className="client-notes-actions" role="group" aria-labelledby={`${timeId}-ask`}>
          <span id={`${timeId}-ask`}>{t('coach.sessions.cancelAsk')}</span>
          <Button
            variant="quiet"
            loading={change.isPending}
            onClick={() => {
              // Awaited on the mutation itself, so it is said even once this item has moved list.
              change.mutateAsync({ id: s.id, change: { kind: 'cancel' } }).then(
                () => {
                  setMode('view');
                  onSaid(t('coach.sessions.cancelledSaid'), !alive.current);
                },
                () => undefined,
              );
            }}
          >
            {t('coach.sessions.cancelYes')}
          </Button>
          <Button
            ref={keepButton}
            variant="quiet"
            disabled={change.isPending}
            onClick={() => {
              change.reset();
              setMode('view');
            }}
          >
            {t('coach.sessions.cancelNo')}
          </Button>
        </div>
      ) : (
        <>
          {s.note !== null && <p className="client-note-body client-session-note">{s.note}</p>}
          {open && (
            <div className="client-notes-actions">
              {upcoming && editable(s) && (
                <>
                  <Button
                    ref={moveButton}
                    variant="quiet"
                    aria-describedby={timeId}
                    onClick={() => {
                      change.reset();
                      setMode('move');
                    }}
                  >
                    {t('coach.sessions.move')}
                  </Button>
                  <Button
                    ref={cancelButton}
                    variant="quiet"
                    aria-describedby={timeId}
                    onClick={() => {
                      change.reset();
                      setMode('cancel');
                    }}
                  >
                    {t('coach.sessions.cancel')}
                  </Button>
                </>
              )}
              {awaitsCompletion(s, now) && (
                <Button
                  variant="quiet"
                  aria-describedby={timeId}
                  loading={change.isPending}
                  onClick={() => {
                    change.mutateAsync({ id: s.id, change: { kind: 'complete' } }).then(
                      () => {
                        // Still here (and its button gone): focus its note button; moved: the heading.
                        onSaid(t('coach.sessions.completedSaid'), !alive.current);
                        if (alive.current) noteButton.current?.focus();
                      },
                      () => undefined,
                    );
                  }}
                >
                  {t('coach.sessions.complete')}
                </Button>
              )}
              <Button
                ref={noteButton}
                variant="quiet"
                aria-describedby={timeId}
                onClick={() => {
                  setMode('note');
                }}
              >
                {s.note === null ? t('coach.sessions.addNote') : t('coach.sessions.editNote')}
              </Button>
            </div>
          )}
        </>
      )}
      {failed && mode !== 'move' && (
        <p role="alert" className="client-points-alert">
          {t(`coach.sessions.failed.${failed}`)}
        </p>
      )}
    </li>
  );
}

/** Adds a session (`session` null) or moves one: date, start, length and joining link. */
function SessionForm({
  clientId,
  session,
  name,
  zone,
  clientTimeZone,
  onDone,
}: {
  clientId: string;
  session: CoachSession | null;
  name: string;
  zone: string;
  clientTimeZone: string;
  onDone: (saved: boolean) => void;
}) {
  const { t } = useTranslation();
  const times = useTimes(zone, clientTimeZone);
  const add = useAddSession(clientId);
  const change = useChangeSession(clientId);
  const save = session ? change : add;
  const [draft, setDraft] = useState<SessionDraft>(() => {
    if (session) {
      const at = wallClockIn(new Date(session.startsAt), zone);
      return {
        date: at.date,
        time: at.time,
        minutes: Math.round((Date.parse(session.endsAt) - Date.parse(session.startsAt)) / 60_000),
        url: session.meetingUrl ?? '',
      };
    }
    return {
      date: addDays(wallClockIn(new Date(), zone).date, 1),
      time: '10:00',
      minutes: SESSION_MINUTES.default,
      url: '',
    };
  });
  const [minutesText, setMinutesText] = useState(String(draft.minutes));
  const [tried, setTried] = useState(false);
  // One write id for the life of the form: a save whose answer was lost, then edited and saved
  // again, changes the session it added instead of adding a second.
  const [writeId] = useState(() => crypto.randomUUID());
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input')?.focus();
  }, []);
  const checked = checkDraft(draft, zone, session?.startsAt);
  const problems = tried && !checked.ok ? checked.problems : [];
  const error = (p: DraftProblem) => (problems.includes(p) ? t(`coach.sessions.error.${p}`) : undefined);
  const update = (patch: Partial<SessionDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    save.reset();
  };
  const theirs = checked.ok ? times.theirs(new Date(checked.startsAt)) : null;
  const failed =
    save.error instanceof SessionWriteFailed ? save.error.reason : save.isError ? 'network' : null;
  return (
    <form
      ref={form}
      className="client-sessions-form"
      noValidate
      aria-label={session ? t('coach.sessions.moveLabel') : t('coach.sessions.addLabel')}
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!checked.ok) {
          requestAnimationFrame(() => {
            form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
          });
          return;
        }
        const values = { startsAt: checked.startsAt, endsAt: checked.endsAt, meetingUrl: checked.meetingUrl };
        const done = () => {
          onDone(true);
        };
        if (session)
          change.mutate({ id: session.id, change: { kind: 'move', ...values } }, { onSuccess: done });
        else add.mutate({ ...values, writeId }, { onSuccess: done });
      }}
    >
      <TextField
        label={t('coach.sessions.date')}
        type="date"
        value={draft.date}
        error={error('date')}
        onChange={(e) => {
          update({ date: e.target.value });
        }}
      />
      <TextField
        label={t('coach.sessions.start')}
        type="time"
        value={draft.time}
        hint={
          theirs
            ? t('coach.sessions.zoneHintTheirs', { zone, name, time: theirs })
            : t('coach.sessions.zoneHint', { zone })
        }
        error={error('time')}
        onChange={(e) => {
          update({ time: e.target.value });
        }}
      />
      <TextField
        label={t('coach.sessions.minutes')}
        type="number"
        inputMode="numeric"
        min={SESSION_MINUTES.min}
        max={SESSION_MINUTES.max}
        value={minutesText}
        error={error('minutes')}
        onChange={(e) => {
          setMinutesText(e.target.value);
          update({ minutes: e.target.value.trim() === '' ? Number.NaN : Number(e.target.value) });
        }}
      />
      <TextField
        className="client-sessions-url"
        label={t('coach.sessions.url')}
        type="url"
        inputMode="url"
        autoComplete="off"
        value={draft.url}
        hint={t('coach.sessions.urlHint')}
        error={error('url')}
        onChange={(e) => {
          update({ url: e.target.value });
        }}
      />
      <p className="field-error client-sessions-wide" role="alert">
        {failed ? t(`coach.sessions.failed.${failed}`) : ''}
      </p>
      <div className="client-notes-actions client-sessions-wide">
        <Button type="submit" variant="secondary" loading={save.isPending}>
          {session ? t('coach.sessions.saveMove') : t('coach.sessions.saveAdd')}
        </Button>
        <Button
          variant="quiet"
          disabled={save.isPending}
          onClick={() => {
            onDone(false);
          }}
        >
          {session ? t('coach.sessions.keep') : t('coach.sessions.discard')}
        </Button>
      </div>
    </form>
  );
}

/** The coach's private note on one session. Saving it empty deletes it. */
function NoteForm({
  clientId,
  session,
  onDone,
}: {
  clientId: string;
  session: CoachSession;
  onDone: (said: string | null) => void;
}) {
  const { t } = useTranslation();
  const save = useSaveSessionNote(clientId);
  const [text, setText] = useState(session.note ?? '');
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  const trimmed = text.trim();
  const deleting = trimmed === '' && session.note !== null;
  return (
    <form
      className="client-notes-form client-session-note-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (trimmed === '' && session.note === null) {
          onDone(null);
          return;
        }
        save.mutate(
          { sessionId: session.id, body: trimmed },
          {
            onSuccess: () => {
              onDone(deleting ? t('coach.sessions.noteDeleted') : t('coach.sessions.noteSaved'));
            },
          },
        );
      }}
    >
      <label htmlFor={id} className="field-label client-notes-label">
        {t('coach.sessions.noteLabel')}
      </label>
      <textarea
        id={id}
        ref={input}
        className="field-input client-notes-input"
        rows={3}
        maxLength={SESSION_NOTE_MAX}
        value={text}
        readOnly={save.isPending}
        onChange={(e) => {
          setText(e.target.value);
          save.reset();
        }}
      />
      <div className="client-notes-actions">
        <Button type="submit" variant="secondary" loading={save.isPending}>
          {deleting ? t('coach.sessions.deleteNote') : t('coach.sessions.saveNote')}
        </Button>
        <Button
          variant="quiet"
          disabled={save.isPending}
          onClick={() => {
            onDone(null);
          }}
        >
          {t('coach.sessions.keep')}
        </Button>
        {save.isError && (
          <span role="alert" className="client-points-alert">
            {save.error instanceof SessionWriteFailed && save.error.reason !== 'network'
              ? t(`coach.sessions.failed.${save.error.reason}`)
              : t('coach.sessions.noteFailed')}
          </span>
        )}
      </div>
    </form>
  );
}
