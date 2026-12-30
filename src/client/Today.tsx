import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { webHaptics } from '@/adapters/haptics';
import { canRecord, canRecordVideo } from '@/adapters/recordingSupport';
import type { QueuedWrite, TickStatus } from '@/shared/queue';
import { supplementsView, type SupplementRow } from '@/shared/supplements';
import { localDateIn, type LocalDate } from '@/shared/time';
import {
  firstName,
  greeting,
  localHour,
  programmeDay,
  todayView,
  undoOf,
  type TodayCard,
} from '@/shared/today';
import { Button } from '@/ui/Button';
import { OrbitDay } from '@/ui/Orbit';
import { orbitLabel } from './orbitLabel';
import { PracticeCard } from '@/ui/PracticeCard';
import { isGuided, plannedTimeShown } from '@/shared/guide';
import { prepareChime } from '@/adapters/chime';
import { unlockPlayer } from '@/adapters/player';
import { BrandMark } from '@/ui/Brand';
import { QuietBoundary } from '@/ui/QuietBoundary';
import { Snackbar } from '@/ui/Snackbar';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { cancel, hold, save, useGuides, useToday, useWaitingWrites, type TodayData } from './today/data';
import { Supplements } from './today/Supplements';
import { savedGlow } from './points/glow';
import { useNow } from './useNow';
import { useMe } from './me/data';
import { REFUSAL_TTL_MS, REFUSED_COPY, useLoggingClosed, useRefused } from './refused';

// The sheets (and Vaul) load after the first paint, so they stay out of the initial bundle.
const FeelSheet = lazy(() => import('./today/FeelSheet').then((m) => ({ default: m.FeelSheet })));
const PracticeSheet = lazy(() => import('./today/PracticeSheet').then((m) => ({ default: m.PracticeSheet })));
const SupplementSheet = lazy(() =>
  import('./today/SupplementSheet').then((m) => ({ default: m.SupplementSheet })),
);
const TodayPoints = lazy(() => import('./points/screens').then((m) => ({ default: m.TodayPoints })));
const TodayMilestone = lazy(() => import('./points/screens').then((m) => ({ default: m.TodayMilestone })));

/** The writes Today makes, whose refusals it explains. */
const TODAY_WRITES = ['tick', 'untick', 'rest', 'unrest', 'feedback'] as const;

/** How long the undo offer stays (brief §8). */
export const UNDO_MS = 5000;
/** The orbit fills for 600 ms; the sheet rises 150 ms after the fill begins (design direction). */
const SHEET_DELAY_MS = 150;

const id = () => crypto.randomUUID();
/** The instant `ms` from now. */
const fromNow = (ms: number) => new Date(Date.now() + ms);
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Today() {
  const { t } = useTranslation();
  const query = useToday();
  const [now, recheck] = useNow();
  const [busy, setBusy] = useState(false);
  // After midnight in the client's time zone the saved list is yesterday's: load today's, once no
  // sheet or undo offer is open (another refetch may still bring it sooner; feedback and undo
  // carry their own day either way). New ticks to the day that has gone are refused meanwhile.
  const stale = query.data !== undefined && localDateIn(now, query.data.timeZone) !== query.data.day;
  const { refetch } = query;
  useEffect(() => {
    if (stale && !busy) void refetch();
  }, [stale, busy, refetch]);

  if (query.data && (!stale || busy))
    return <TodayLoaded data={query.data} now={now} recheck={recheck} onBusy={setBusy} />;
  const offlineNewDay = stale && query.fetchStatus === 'paused';
  return (
    <main className="client-page today">
      <h1 className="font-display text-title">{t('today.title')}</h1>
      {offlineNewDay || query.isError ? (
        <ErrorState
          title={offlineNewDay ? t('today.newDayTitle') : t('ui.errorTitle')}
          body={offlineNewDay ? t('today.newDayBody') : t('ui.errorBody')}
          retryLabel={t('ui.retry')}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <Skeleton lines={3} label={t('ui.loading')} />
      )}
    </main>
  );
}

/** An untick kept back on this device while its undo offer shows. */
interface Held {
  id: string;
  itemId: string;
  day: LocalDate;
  /** The tick it takes away, to put back if it has gone by the time of Undo. */
  before: TickStatus;
}

interface Undo {
  message: string;
  /** What Undo saves; null when there is nothing to save. */
  write: QueuedWrite | null;
  /** Undo takes this held untick back out of the queue instead. */
  held?: Held;
  /** The practice to return focus to after Undo (else the heading). */
  itemId?: string;
  /** What the offer is about (aboutOf), so a refusal of that write may take its place. */
  about?: string;
}

/** What a write is about: a practice's day or a day's rest. */
const aboutOf = (w: QueuedWrite) =>
  w.kind === 'tick' || w.kind === 'untick' || w.kind === 'feedback'
    ? `item:${w.itemId}:${w.day}`
    : w.kind === 'message'
      ? `message:${w.id}`
      : `rest:${w.day}`;

/**
 * How long a held untick may wait while its offer is paused (a sheet open, the offer focused):
 * the backstop if the app is closed meanwhile.
 */
const HOLD_MAX_MS = 60_000;
/**
 * The untick's stored hold outlasts its offer by this much, so the queue never sends it while
 * Undo still shows: the offer ending lets it go. The hold only matters if the app closes first.
 */
const HOLD_GRACE_MS = 2000;

function TodayLoaded({
  data,
  now,
  recheck,
  onBusy,
}: {
  data: TodayData;
  now: Date;
  recheck: () => void;
  onBusy: (busy: boolean) => void;
}) {
  // The microphone shows only to a client who agreed to send voice notes, on a browser that records.
  const consents = useMe().data?.consents;
  const voiceConsent = consents?.find((c) => c.kind === 'voice_notes')?.granted === true;
  const videoConsent = consents?.find((c) => c.kind === 'video_notes')?.granted === true;
  const [recordable] = useState(canRecord);
  const [filmable] = useState(canRecordVideo);
  const { t, i18n } = useTranslation();
  const queue = useWaitingWrites();
  const view = todayView(data.items, queue, data.day, i18n.language);
  const partlyDone = view.cards.filter((c) => c.status === 'partial').length;
  const guides = useGuides(data.items.map((i) => i.practice_id));
  // The level, as the orbit's brightness: as last shown on this device until the points load.
  const [glow, setGlow] = useState(savedGlow);
  const [feelFor, setFeelFor] = useState<{ itemId: string; day: LocalDate } | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  /** The open practice was opened with Start: its recording or timer runs at once. */
  const [autostart, setAutostart] = useState(false);
  /** The supplement whose details are open. */
  const [supplementFor, setSupplementFor] = useState<string | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  /**
   * A refusal's reason waiting for an unrelated undo offer to end (it never cuts one short), and
   * when it was refused: one that waited past REFUSAL_TTL_MS is dropped, as it would lack context.
   */
  const [later, setLater] = useState<{ message: string; at: number } | null>(null);
  if (undo === null && later !== null) {
    setLater(null);
    setUndo({ message: later.message, write: null });
  }
  useEffect(() => {
    if (!later) return;
    const timer = setTimeout(
      () => {
        setLater(null);
      },
      Math.max(0, later.at + REFUSAL_TTL_MS - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [later]);
  // Logging closed (consent withdrawn, or a refusal said so): nothing new is offered.
  const closedCause = useLoggingClosed();
  const closed = closedCause !== null;
  const closedId = useId();
  /** Why nothing new is offered, with the way back to Me when it's the consent. */
  const closedNote = (id?: string) =>
    closedCause && (
      <p id={id} className="field-hint today-closed">
        {closedCause === 'consent' ? (
          <Trans i18nKey="today.paused" components={{ me: <Link to="/me" /> }} />
        ) : (
          t('today.closed')
        )}
      </p>
    );
  const [holdUndo, setHoldUndo] = useState(false);
  const sheetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The tick whose feeling sheet is about to rise. */
  const sheetFor = useRef<{ itemId: string; day: LocalDate } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const sheetOpen = feelFor !== null || details !== null || supplementFor !== null;
  // What opened the sheet now open, for its focus to go back to as it closes (DECISIONS 2026-12-28).
  const sheetOpener = useRef<string | null>(null);
  useEffect(() => {
    if (feelFor) sheetOpener.current = `[data-item="${CSS.escape(feelFor.itemId)}"] .practice-tick`;
    else if (details) sheetOpener.current = `[data-item="${CSS.escape(details)}"] .practice-open`;
    else if (supplementFor)
      sheetOpener.current = `[data-supplement="${CSS.escape(supplementFor)}"] .supplement-open`;
  }, [feelFor, details, supplementFor]);
  const returnFocus = useCallback(() => {
    const opener = sheetOpener.current;
    return (opener ? document.querySelector<HTMLElement>(opener) : null) ?? heading.current;
  }, []);
  const paused = sheetOpen || holdUndo;

  const busy = sheetOpen || undo !== null;
  useEffect(() => {
    onBusy(busy);
  }, [busy, onBusy]);

  // "Not done yet" deletes the completion and, with it, the feeling and note logged for it, which
  // no undo could bring back. So the untick is stored held (it survives the app closing) and only
  // sent once its offer ends; Undo takes it back out unsent. Leaving the screen lets it go.
  const undoRef = useRef(undo);
  useEffect(() => {
    undoRef.current = undo;
  }, [undo]);
  useEffect(
    () => () => {
      const held = undoRef.current?.held;
      if (held) hold(held.id, null);
      if (sheetTimer.current) clearTimeout(sheetTimer.current);
      onBusy(false);
    },
    [onBusy],
  );
  // Leaving the app ends the offer: timers stop in the background, so a held untick goes now
  // rather than being sent later while its Undo still shows.
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState !== 'hidden' || !undoRef.current) return;
      const held = undoRef.current.held;
      if (held) hold(held.id, null);
      undoRef.current = null;
      setLater(null);
      setUndo(null);
    };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);

  // While the offer is paused the untick stays held (renewed, so a closed app still sends it
  // within HOLD_MAX_MS); once the offer runs again it has UNDO_MS left.
  useEffect(() => {
    const held = undo?.held;
    if (!held) return;
    const renew = () => {
      hold(held.id, fromNow(paused ? HOLD_MAX_MS : UNDO_MS + HOLD_GRACE_MS));
    };
    renew();
    if (!paused) return;
    const timer = setInterval(renew, HOLD_MAX_MS / 2);
    return () => {
      clearInterval(timer);
    };
  }, [undo, paused]);

  // The undo offer lasts UNDO_MS once no sheet covers it and nobody is reaching for it.
  useEffect(() => {
    if (!undo || paused) return;
    const timer = setTimeout(() => {
      if (undo.held) hold(undo.held.id, null);
      undoRef.current = null;
      setUndo(null);
    }, UNDO_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [undo, paused]);

  /** Shows a new offer; one it replaces lets its held untick go. */
  const offerUndo = (next: Undo | null) => {
    const prev = undoRef.current;
    if (prev?.held) hold(prev.held.id, null);
    undoRef.current = next;
    setUndo(next);
  };
  const cancelSheet = () => {
    if (sheetTimer.current) clearTimeout(sheetTimer.current);
    sheetTimer.current = null;
    sheetFor.current = null;
  };

  // A write the server refused has left the queue, so the screen is back to the server's view:
  // say why, in place of the undo offer for that write (there is nothing left to undo). An offer
  // about something else is never cut short (its held untick would go at once): the reason waits
  // for it to end. A refused tick takes its feeling sheet with it; feedback refused for want of
  // its tick says nothing more.
  useRefused(TODAY_WRITES, ({ write, reason }) => {
    if (write.kind === 'feedback' && reason === 'other') return;
    if (write.kind === 'tick') {
      const same = (f: { itemId: string; day: LocalDate } | null) =>
        f?.itemId === write.itemId && f.day === write.day;
      if (same(sheetFor.current)) cancelSheet();
      setFeelFor((f) => (same(f) ? null : f));
    }
    const message = t(REFUSED_COPY[reason]);
    const current = undoRef.current;
    if (current && (current.write || current.held) && current.about !== aboutOf(write)) {
      setLater({ message, at: Date.now() });
      return;
    }
    offerUndo({ message, write: null });
  });
  /** False, and the screen reloads, when the client's day has turned over since it loaded. */
  const sameDay = () => {
    if (localDateIn(new Date(), data.timeZone) === data.day) return true;
    recheck();
    return false;
  };
  const tz = data.timeZone;
  /** Takes a held untick back; if it has gone already, ticks the practice again as it was. */
  const restore = async (held: Held) => {
    if (await cancel(held.id)) return;
    const untick: QueuedWrite = { kind: 'untick', id: held.id, itemId: held.itemId, day: held.day };
    const again = undoOf(untick, held.before, id(), new Date(), tz);
    if (again) save(again);
  };

  const tick = (card: TodayCard, status: TickStatus) => {
    if (closed) return;
    const itemId = card.item.item_id;
    const held = undoRef.current?.held;
    if (held?.itemId === itemId && held.day === data.day) {
      // Taken back moments ago: put it back rather than delete it and add it again.
      undoRef.current = null;
      setUndo(null);
      webHaptics.tick();
      void restore(held).then(() => {
        if (status === 'done' && held.before === 'partial')
          save({
            kind: 'tick',
            id: id(),
            itemId,
            day: held.day,
            tz,
            status,
            completedAt: new Date().toISOString(),
            change: true,
          });
      });
      return;
    }
    if (!sameDay()) return;
    const before = card.status;
    const write: QueuedWrite = {
      kind: 'tick',
      id: id(),
      itemId,
      day: data.day,
      tz,
      status,
      completedAt: new Date().toISOString(),
      ...(before === null ? {} : { change: true }),
    };
    webHaptics.tick();
    save(write);
    offerUndo({
      message: t(status === 'done' ? 'today.snackDone' : 'today.snackPartly'),
      write: undoOf(write, before, id(), new Date(), tz),
      itemId,
      about: aboutOf(write),
    });
    cancelSheet();
    if (before === null) {
      const day = data.day;
      sheetFor.current = { itemId, day };
      sheetTimer.current = setTimeout(
        () => {
          sheetTimer.current = null;
          sheetFor.current = null;
          setFeelFor({ itemId, day });
        },
        reducedMotion() ? 0 : SHEET_DELAY_MS,
      );
    }
  };
  const untick = (card: TodayCard) => {
    const itemId = card.item.item_id;
    // A second tap before the first untick shows: it is already held.
    const held = undoRef.current?.held;
    if (closed || card.status === null || (held?.itemId === itemId && held.day === data.day) || !sameDay())
      return;
    cancelSheet();
    const write: QueuedWrite = {
      kind: 'untick',
      id: id(),
      itemId,
      day: data.day,
      holdUntil: fromNow(UNDO_MS + HOLD_GRACE_MS).toISOString(),
    };
    save(write);
    offerUndo({
      message: t('today.snackNotDone'),
      write: null,
      held: { id: write.id, itemId, day: data.day, before: card.status },
      itemId,
      about: aboutOf(write),
    });
  };
  const setRest = (on: boolean) => {
    if (closed || !sameDay()) return;
    const write: QueuedWrite = { kind: on ? 'rest' : 'unrest', id: id(), day: data.day };
    save(write);
    offerUndo({
      message: t(on ? 'today.snackRest' : 'today.snackUnrest'),
      write: undoOf(write, null, id(), new Date(), tz),
      about: aboutOf(write),
    });
  };
  /**
   * A supplement taken, or taken back: queued as a practice tick is, but with no feeling sheet and
   * no undo offer (a second tap is the undo; nothing is lost with it, as a supplement has no note).
   */
  const takeSupplement = (row: SupplementRow, taken: boolean) => {
    if (closed || row.taken === taken || !sameDay()) return;
    const itemId = row.row.item_id;
    webHaptics.tick();
    save(
      taken
        ? {
            kind: 'tick',
            id: id(),
            itemId,
            day: data.day,
            tz,
            status: 'done',
            completedAt: new Date().toISOString(),
          }
        : { kind: 'untick', id: id(), itemId, day: data.day },
    );
  };
  const takeBack = () => {
    const u = undoRef.current;
    if (!u) return;
    undoRef.current = null;
    setUndo(null);
    cancelSheet();
    setFeelFor(null);
    // Undo belongs to a write already made, so it goes through even after midnight.
    if (u.held) void restore(u.held);
    else if (u.write) save(u.write);
    // The Undo button is going: put focus back where the change was made.
    const itemId = u.itemId;
    requestAnimationFrame(() => {
      const card = itemId
        ? document.querySelector<HTMLElement>(`[data-item="${CSS.escape(itemId)}"] .practice-tick`)
        : null;
      (card ?? heading.current)?.focus();
    });
  };

  const name = firstName(data.name);
  const part = greeting(localHour(now, tz), i18n.language);
  const title = name ? t(`today.greetingNamed.${part}`, { name }) : t(`today.greeting.${part}`);
  const position = programmeDay(data.programmes, data.day);
  const detailsCard = view.cards.find((c) => c.item.item_id === details) ?? null;
  const supplements = supplementsView(data.supplements ?? [], queue, data.day, i18n.language);
  const supplementShown = supplements.find((r) => r.row.item_id === supplementFor) ?? null;

  return (
    <main className="client-page today">
      <header className="today-header">
        <BrandMark className="today-logo" />
        {position && (
          <p className="today-day">
            <span aria-hidden="true">{t('today.dayShort', position)}</span>
            <span className="sr-only">{t('today.dayLong', position)}</span>
          </p>
        )}
        <h1 ref={heading} tabIndex={-1} className="font-display text-title">
          {title}
        </h1>
      </header>

      <div className="today-orbit">
        <OrbitDay
          day={{
            practices: view.cards.map((c) => ({
              id: c.item.item_id,
              done: c.status !== null,
              ...(c.status === 'partial' ? { partial: true } : {}),
            })),
            rest: view.rest,
          }}
          label={view.rest ? t('ui.restDay') : orbitLabel(t, 'day', view.done, partlyDone, view.cards.length)}
          glow={glow}
        />
        <div className="today-points">
          <QuietBoundary>
            <Suspense fallback={null}>
              <TodayPoints day={data.day} view={view} onGlow={setGlow} />
            </Suspense>
          </QuietBoundary>
        </div>
      </div>

      {view.rest ? (
        <section className="today-rest" aria-labelledby="today-rest-title">
          <h2 id="today-rest-title" className="state-title">
            {t('today.restOn')}
          </h2>
          <p className="state-body">{t('today.restBody')}</p>
          {view.restQueued && <p className="today-queued">{t('ui.queued')}</p>}
          {closed ? (
            closedNote(closedId)
          ) : (
            <Button
              variant="secondary"
              onClick={() => {
                setRest(false);
              }}
            >
              {t('today.restUndo')}
            </Button>
          )}
        </section>
      ) : view.cards.length === 0 ? (
        <EmptyState title={t('today.empty')} illustration={false} />
      ) : (
        <>
          <ul className="today-list">
            {view.cards.map((card, i) => {
              const minutes = card.item.duration_min
                ? t('ui.minutes', { count: card.item.duration_min })
                : null;
              const guide = guides[card.item.practice_id];
              // Day or night (the practice's own) leads the line; the time it's planned for is left
              // out when it only says the same again (a night practice in the evening).
              const daypart = guide?.daypart ?? null;
              const slot = card.item.time_of_day;
              const when = plannedTimeShown(daypart, slot) ? t(`today.timeOfDay.${slot}`) : null;
              const detail = [minutes, when, card.status === 'partial' ? t('today.partly') : null]
                .filter(Boolean)
                .join(' · ');
              return (
                <li key={card.item.item_id} className="today-item" data-item={card.item.item_id}>
                  <PracticeCard
                    type={card.item.type}
                    title={card.title}
                    detail={detail}
                    done={card.status !== null}
                    partial={card.status === 'partial'}
                    queued={card.queued}
                    queuedLabel={t('ui.queued')}
                    unavailable={closed}
                    next={!closed && i === view.cards.findIndex((c) => c.status === null)}
                    describedBy={closed ? closedId : undefined}
                    tickLabel={t('today.tick', { title: card.title })}
                    daypart={daypart ? { kind: daypart, label: t(`today.daypart.${daypart}`) } : undefined}
                    start={
                      isGuided(guide, card.item.duration_min)
                        ? {
                            label: t('today.start'),
                            name: t('today.startNamed', { title: card.title }),
                            onStart: () => {
                              // The tap that starts it lets its sound play later (iOS): the
                              // recording when there is one, otherwise the timer's chime.
                              if (guide?.audio_path) unlockPlayer();
                              else prepareChime();
                              setAutostart(true);
                              setDetails(card.item.item_id);
                            },
                          }
                        : undefined
                    }
                    onOpen={() => {
                      setAutostart(false);
                      setDetails(card.item.item_id);
                    }}
                    onToggle={() => {
                      if (card.status === null) tick(card, 'done');
                      else untick(card);
                    }}
                    onLongPress={() => {
                      if (card.status === null) {
                        tick(card, 'partial'); // the tick's own haptic
                        return;
                      }
                      webHaptics.long();
                      setAutostart(false);
                      setDetails(card.item.item_id);
                    }}
                  />
                </li>
              );
            })}
          </ul>
          {closed ? (
            closedNote(closedId)
          ) : (
            <Button
              variant="quiet"
              onClick={() => {
                setRest(true);
              }}
            >
              {t('today.restTake')}
            </Button>
          )}
        </>
      )}

      <Supplements
        rows={supplements}
        closed={closed}
        // One closed note is on screen whenever logging is closed (the rest section's, the list's, or
        // this one when neither is there), always with closedId.
        describedBy={closed ? closedId : undefined}
        note={closed && !view.rest && view.cards.length === 0 ? closedNote(closedId) : null}
        onToggle={(row) => {
          takeSupplement(row, !row.taken);
        }}
        onDetails={(row) => {
          setSupplementFor(row.row.item_id);
        }}
      />

      <QuietBoundary>
        <Suspense fallback={null}>
          <TodayMilestone day={data.day} view={view} />
        </Suspense>
      </QuietBoundary>

      <Snackbar
        message={undo?.message ?? null}
        actionLabel={undo?.write || undo?.held ? t('today.undo') : undefined}
        onAction={takeBack}
        onHold={setHoldUndo}
      />

      <QuietBoundary
        onError={() => {
          setFeelFor(null);
          setDetails(null);
          setSupplementFor(null);
        }}
      >
        <Suspense fallback={null}>
          <FeelSheet
            returnFocus={returnFocus}
            open={feelFor !== null}
            onClose={() => {
              setFeelFor(null);
            }}
            voice={voiceConsent && recordable}
            video={filmable && consents !== undefined}
            videoConsent={videoConsent}
            onSave={(mood, note, spoken) => {
              // Feedback belongs to its tick's day, even if midnight has passed since.
              if (feelFor)
                save({ kind: 'feedback', id: id(), ...feelFor, mood, note, ...(spoken ? { spoken } : {}) });
              setFeelFor(null);
              // A note gets a word of thanks, unless the tick's undo is still on offer.
              if (note && !undoRef.current?.write && !undoRef.current?.held)
                offerUndo({ message: t('today.noteSaved'), write: null });
            }}
          />

          <PracticeSheet
            returnFocus={returnFocus}
            card={detailsCard}
            guide={detailsCard ? guides[detailsCard.item.practice_id] : undefined}
            autostart={autostart}
            closedNote={closedNote()}
            onClose={() => {
              setDetails(null);
            }}
            onDone={() => {
              if (detailsCard) tick(detailsCard, 'done');
              setDetails(null);
            }}
            onPartly={() => {
              if (detailsCard) tick(detailsCard, 'partial');
              setDetails(null);
            }}
            onNotDone={() => {
              if (detailsCard) untick(detailsCard);
              setDetails(null);
            }}
          />

          <SupplementSheet
            returnFocus={returnFocus}
            row={supplementShown}
            closedNote={closedNote()}
            onClose={() => {
              setSupplementFor(null);
            }}
            onTaken={() => {
              if (supplementShown) takeSupplement(supplementShown, true);
              setSupplementFor(null);
            }}
            onNotTaken={() => {
              if (supplementShown) takeSupplement(supplementShown, false);
              setSupplementFor(null);
            }}
          />
        </Suspense>
      </QuietBoundary>
    </main>
  );
}
