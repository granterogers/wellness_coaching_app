import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { webHaptics } from '@/adapters/haptics';
import type { Mood } from '@/shared/practice';
import type { QueuedWrite, TickStatus } from '@/shared/queue';
import { localDateIn } from '@/shared/time';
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
import { UiGlyph } from '@/ui/Glyph';
import { OrbitDay } from '@/ui/Orbit';
import { PracticeCard } from '@/ui/PracticeCard';
import { QuietBoundary } from '@/ui/QuietBoundary';
import { Snackbar } from '@/ui/Snackbar';
import { EmptyState, ErrorState, Skeleton } from '@/ui/States';
import { save, useToday, useWaitingWrites, type TodayData } from './today/data';

// The sheets (and Vaul) load after the first paint, so they stay out of the initial bundle.
const FeelSheet = lazy(() => import('./today/FeelSheet').then((m) => ({ default: m.FeelSheet })));
const PracticeSheet = lazy(() => import('./today/PracticeSheet').then((m) => ({ default: m.PracticeSheet })));

/** How long the undo offer stays (brief §8). */
export const UNDO_MS = 5000;
/** The orbit fills for 600 ms; the sheet rises 150 ms after the fill begins (design direction). */
const SHEET_DELAY_MS = 150;

const id = () => crypto.randomUUID();
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How often the screen checks whether the client's day has turned over (and the greeting). */
const CLOCK_MS = 30_000;

/** The current time, updated every CLOCK_MS and whenever the app becomes visible again. */
function useNow(): [Date, () => void] {
  const [now, setNow] = useState(() => new Date());
  const update = useCallback(() => {
    setNow(new Date());
  }, []);
  useEffect(() => {
    const timer = setInterval(update, CLOCK_MS);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [update]);
  return [now, update];
}

export function Today() {
  const { t } = useTranslation();
  const query = useToday();
  const [now, recheck] = useNow();
  // After midnight in the client's time zone the saved list is yesterday's: load today's, and
  // never let a tap write to the day that has gone.
  const stale = query.data !== undefined && localDateIn(now, query.data.timeZone) !== query.data.day;
  const { refetch } = query;
  useEffect(() => {
    if (stale) void refetch();
  }, [stale, refetch]);

  if (query.data && !stale) return <TodayLoaded data={query.data} now={now} recheck={recheck} />;
  const failed = query.isError || (stale && query.fetchStatus === 'paused');
  return (
    <main className="client-page today">
      <h1 className="font-display text-title">{t('today.title')}</h1>
      {failed ? (
        <ErrorState
          title={t('ui.errorTitle')}
          body={t('ui.errorBody')}
          retryLabel={t('ui.retry')}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <Skeleton lines={3} label={t('ui.loading')} />
      )}
    </main>
  );
}

interface Undo {
  message: string;
  /** What Undo saves; null when there is nothing to undo (a message only). */
  write: QueuedWrite | null;
  /** Undo takes back the held untick instead of saving anything. */
  cancelsHeld?: boolean;
  /** The practice to return focus to after Undo (else the heading). */
  itemId?: string;
}

function TodayLoaded({ data, now, recheck }: { data: TodayData; now: Date; recheck: () => void }) {
  const { t, i18n } = useTranslation();
  const queue = useWaitingWrites();
  // "Not done yet" deletes the completion and, with it, the feeling and note logged for it, which
  // an undo couldn't bring back. So it waits here, shown but unsent, until the undo offer ends.
  const [held, setHeld] = useState<QueuedWrite | null>(null);
  const view = todayView(data.items, held ? [...queue, held] : queue, data.day, i18n.language);
  const [feelFor, setFeelFor] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [holdUndo, setHoldUndo] = useState(false);
  const sheetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const sheetOpen = feelFor !== null || details !== null;

  // The held untick is saved when the offer ends, and if the page goes away first.
  const heldRef = useRef(held);
  useEffect(() => {
    heldRef.current = held;
  }, [held]);
  useEffect(() => {
    const flush = () => {
      if (heldRef.current) save(heldRef.current);
      heldRef.current = null;
    };
    addEventListener('pagehide', flush);
    return () => {
      removeEventListener('pagehide', flush);
      flush();
      if (sheetTimer.current) clearTimeout(sheetTimer.current);
    };
  }, []);
  const commitHeld = () => {
    if (held) save(held);
    heldRef.current = null;
    setHeld(null);
  };

  // The undo offer lasts UNDO_MS once no sheet covers it and nobody is reaching for it.
  useEffect(() => {
    if (!undo || sheetOpen || holdUndo) return;
    const timer = setTimeout(() => {
      if (heldRef.current) save(heldRef.current);
      heldRef.current = null;
      setHeld(null);
      setUndo(null);
    }, UNDO_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [undo, sheetOpen, holdUndo]);

  const offerUndo = (next: Undo) => {
    setHoldUndo(false);
    setUndo(next);
  };
  const cancelSheet = () => {
    if (sheetTimer.current) clearTimeout(sheetTimer.current);
    sheetTimer.current = null;
  };
  /** False, and the screen reloads, when the client's day has turned over since it loaded. */
  const sameDay = () => {
    if (localDateIn(new Date(), data.timeZone) === data.day) return true;
    recheck();
    return false;
  };

  const tz = data.timeZone;
  const tick = (card: TodayCard, status: TickStatus) => {
    if (!sameDay()) return;
    commitHeld();
    const before = card.status;
    const write: QueuedWrite = {
      kind: 'tick',
      id: id(),
      itemId: card.item.item_id,
      day: data.day,
      tz,
      status,
      completedAt: new Date().toISOString(),
      ...(before === null ? {} : { change: true }),
    };
    webHaptics.tick();
    save(write);
    const itemId = card.item.item_id;
    offerUndo({
      message: t(status === 'done' ? 'today.snackDone' : 'today.snackPartly'),
      write: undoOf(write, before, id(), new Date(), tz),
      itemId,
    });
    cancelSheet();
    if (before === null)
      sheetTimer.current = setTimeout(
        () => {
          sheetTimer.current = null;
          setFeelFor(itemId);
        },
        reducedMotion() ? 0 : SHEET_DELAY_MS,
      );
  };
  const untick = (card: TodayCard) => {
    if (!sameDay()) return;
    commitHeld();
    cancelSheet();
    const itemId = card.item.item_id;
    setHeld({ kind: 'untick', id: id(), itemId, day: data.day });
    offerUndo({ message: t('today.snackNotDone'), write: null, cancelsHeld: true, itemId });
  };
  const setRest = (on: boolean) => {
    if (!sameDay()) return;
    commitHeld();
    const write: QueuedWrite = { kind: on ? 'rest' : 'unrest', id: id(), day: data.day };
    save(write);
    offerUndo({
      message: t(on ? 'today.snackRest' : 'today.snackUnrest'),
      write: undoOf(write, null, id(), new Date(), tz),
    });
  };
  const feedback = (itemId: string, mood: Mood, note: string | null) => {
    if (!sameDay()) return;
    save({ kind: 'feedback', id: id(), itemId, day: data.day, mood, note });
  };
  const takeBack = () => {
    if (!undo) return;
    if (undo.cancelsHeld) {
      heldRef.current = null;
      setHeld(null);
    } else if (undo.write && sameDay()) save(undo.write);
    cancelSheet();
    setFeelFor(null);
    setUndo(null);
    // The Undo button is going: put focus back where the change was made.
    const itemId = undo.itemId;
    requestAnimationFrame(() => {
      const card = itemId
        ? document.querySelector<HTMLElement>(`[data-item="${CSS.escape(itemId)}"] .practice`)
        : null;
      (card ?? heading.current)?.focus();
    });
  };

  const name = firstName(data.name);
  const part = greeting(localHour(now, tz));
  const title = name ? t(`today.greetingNamed.${part}`, { name }) : t(`today.greeting.${part}`);
  const position = programmeDay(data.programmes, data.day);
  const detailsCard = view.cards.find((c) => c.item.item_id === details) ?? null;

  return (
    <main className="client-page today">
      <header className="today-header">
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

      <OrbitDay
        day={{
          practices: view.cards.map((c) => ({ id: c.item.item_id, done: c.status !== null })),
          rest: view.rest,
        }}
        label={view.rest ? t('ui.restDay') : t('ui.orbitDay', { done: view.done, count: view.cards.length })}
      />

      {view.rest ? (
        <section className="today-rest" aria-labelledby="today-rest-title">
          <h2 id="today-rest-title" className="state-title">
            {t('today.restOn')}
          </h2>
          <p className="state-body">{t('today.restBody')}</p>
          {view.restQueued && <p className="today-queued">{t('ui.queued')}</p>}
          <Button
            variant="secondary"
            onClick={() => {
              setRest(false);
            }}
          >
            {t('today.restUndo')}
          </Button>
        </section>
      ) : view.cards.length === 0 ? (
        <EmptyState title={t('today.empty')} />
      ) : (
        <>
          <ul className="today-list">
            {view.cards.map((card) => {
              const minutes = card.item.duration_min
                ? t('ui.minutes', { count: card.item.duration_min })
                : null;
              const when = t(`today.timeOfDay.${card.item.time_of_day}`);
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
                    queued={card.queued}
                    queuedLabel={t('ui.queued')}
                    onToggle={() => {
                      if (card.status === null) tick(card, 'done');
                      else untick(card);
                    }}
                    onLongPress={() => {
                      if (card.status === null) tick(card, 'partial');
                      else setDetails(card.item.item_id);
                    }}
                  />
                  <button
                    type="button"
                    className="today-more"
                    aria-label={t('today.more', { title: card.title })}
                    onClick={() => {
                      setDetails(card.item.item_id);
                    }}
                  >
                    <UiGlyph name="more" />
                  </button>
                </li>
              );
            })}
          </ul>
          <Button
            variant="quiet"
            onClick={() => {
              setRest(true);
            }}
          >
            {t('today.restTake')}
          </Button>
        </>
      )}

      <Snackbar
        message={undo?.message ?? null}
        actionLabel={undo?.write || undo?.cancelsHeld ? t('today.undo') : undefined}
        onAction={takeBack}
        onHold={setHoldUndo}
      />

      <QuietBoundary>
        <Suspense fallback={null}>
          <FeelSheet
            open={feelFor !== null}
            onClose={() => {
              setFeelFor(null);
            }}
            onSave={(mood, note) => {
              if (feelFor) feedback(feelFor, mood, note);
              setFeelFor(null);
              // A note gets a word of thanks, unless the tick's undo is still on offer.
              if (note)
                setUndo((u) =>
                  u?.write || u?.cancelsHeld ? u : { message: t('today.noteSaved'), write: null },
                );
            }}
          />

          <PracticeSheet
            card={detailsCard}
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
        </Suspense>
      </QuietBoundary>
    </main>
  );
}
