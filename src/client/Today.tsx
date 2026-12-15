import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { webHaptics } from '@/adapters/haptics';
import type { Mood } from '@/shared/practice';
import type { QueuedWrite, TickStatus } from '@/shared/queue';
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

export function Today() {
  const { t } = useTranslation();
  const query = useToday();

  if (query.data) return <TodayLoaded data={query.data} />;
  return (
    <main className="client-page today">
      <h1 className="font-display text-title">{t('today.title')}</h1>
      {query.isError ? (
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
  write: QueuedWrite | null;
}

function TodayLoaded({ data }: { data: TodayData }) {
  const { t, i18n } = useTranslation();
  const queue = useWaitingWrites();
  const view = todayView(data.items, queue, data.day, i18n.language);
  const [feelFor, setFeelFor] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const sheetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sheetOpen = feelFor !== null || details !== null;

  useEffect(
    () => () => {
      if (sheetTimer.current) clearTimeout(sheetTimer.current);
    },
    [],
  );

  // The undo offer lasts UNDO_MS once no sheet covers it, so it can always be reached.
  useEffect(() => {
    if (!undo || sheetOpen) return;
    const timer = setTimeout(() => {
      setUndo(null);
    }, UNDO_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [undo, sheetOpen]);

  const offerUndo = (message: string, write: QueuedWrite | null) => {
    setUndo({ message, write });
  };

  const tz = data.timeZone;
  const tick = (card: TodayCard, status: TickStatus) => {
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
    offerUndo(
      t(status === 'done' ? 'today.snackDone' : 'today.snackPartly'),
      undoOf(write, before, id(), new Date(), tz),
    );
    if (before === null) {
      if (sheetTimer.current) clearTimeout(sheetTimer.current);
      const itemId = card.item.item_id;
      sheetTimer.current = setTimeout(
        () => {
          setFeelFor(itemId);
        },
        reducedMotion() ? 0 : SHEET_DELAY_MS,
      );
    }
  };
  const untick = (card: TodayCard) => {
    const write: QueuedWrite = { kind: 'untick', id: id(), itemId: card.item.item_id, day: data.day };
    save(write);
    offerUndo(t('today.snackNotDone'), undoOf(write, card.status, id(), new Date(), tz));
  };
  const setRest = (on: boolean) => {
    const write: QueuedWrite = { kind: on ? 'rest' : 'unrest', id: id(), day: data.day };
    save(write);
    offerUndo(t(on ? 'today.snackRest' : 'today.snackUnrest'), undoOf(write, null, id(), new Date(), tz));
  };
  const feedback = (itemId: string, mood: Mood, note: string | null) => {
    save({ kind: 'feedback', id: id(), itemId, day: data.day, mood, note });
  };

  const name = firstName(data.name);
  const part = greeting(localHour(new Date(), tz));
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
        <h1 className="font-display text-title">{title}</h1>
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
                <li key={card.item.item_id} className="today-item">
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
        actionLabel={undo?.write ? t('today.undo') : undefined}
        onAction={() => {
          if (undo?.write) save(undo.write);
          setUndo(null);
          setFeelFor(null);
        }}
      />

      <Suspense fallback={null}>
        <FeelSheet
          open={feelFor !== null}
          onClose={() => {
            setFeelFor(null);
          }}
          onSave={(mood, note) => {
            if (feelFor) feedback(feelFor, mood, note);
            setFeelFor(null);
            if (note) offerUndo(t('today.noteSaved'), null);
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
    </main>
  );
}
