import { useEffect, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { webHaptics } from '@/adapters/haptics';
import { newMilestones, type Milestone } from '@/shared/points';
import type { Progress } from '@/shared/progress';
import { Button } from '@/ui/Button';
import { saveSeenMilestones, seenMilestones } from './data';

/** The card waits for the orbit's fill (600 ms after a 90 ms start). */
const CARD_DELAY_MS = 700;
/** How long "+20" stays beside the points after they rise. */
const GAINED_MS = 2400;

/** The orbit's brightness for a level: grows with every point, full from level 10 (never a bar). */
export function glowOf(progress: Progress): number {
  return Math.min(1, (progress.level.level - 1 + progress.level.progress) / 9);
}

/**
 * Level and points under Today's orbit, with what was just earned beside them for a moment. Points
 * only ever rise; when they fall back (an undo) nothing is said.
 */
export function PointsLine({ progress }: { progress: Progress }) {
  const { t, i18n } = useTranslation();
  const previous = useRef<number | null>(null);
  const [gained, setGained] = useState<{ amount: number; key: number } | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = progress.points;
    if (before === null || progress.points <= before) return;
    setGained({ amount: progress.points - before, key: Date.now() });
  }, [progress.points]);
  useEffect(() => {
    if (!gained) return;
    const timer = setTimeout(() => {
      setGained(null);
    }, GAINED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [gained]);
  const points = new Intl.NumberFormat(i18n.language).format(progress.points);
  return (
    <p className="points-line">
      <span>{t('points.line', { level: progress.level.level, points, count: progress.points })}</span>
      {gained && (
        <span key={gained.key} className="points-gained" aria-hidden="true">
          {t('points.gainedShort', { count: gained.amount })}
        </span>
      )}
      <span className="sr-only" aria-live="polite">
        {gained ? t('points.gained', { count: gained.amount }) : ''}
      </span>
    </p>
  );
}

/**
 * A card for a level or streak mark reached and never shown on this device. Each shows once ever;
 * several reached at once (a first open, a night offline) show as the latest.
 */
export function MilestoneCard({ progress }: { progress: Progress }) {
  const { t } = useTranslation();
  const [card, setCard] = useState<Milestone | null>(null);
  const streakLength = progress.streak?.current ?? 0;
  useEffect(() => {
    const { cards, seen } = newMilestones(
      { points: progress.points, streak: progress.streak },
      seenMilestones(),
    );
    if (cards.length === 0) return;
    saveSeenMilestones(seen);
    // After the orbit has filled (design direction: the point lights, then the ring fills). It is
    // already recorded as shown, so if the points move again first it shows straight away.
    let shown = false;
    const show = () => {
      shown = true;
      setCard(cards.at(-1) ?? null);
    };
    const timer = setTimeout(() => {
      show();
      webHaptics.tick();
    }, CARD_DELAY_MS);
    return () => {
      clearTimeout(timer);
      if (!shown) show();
    };
    // The streak object is new on every render; its length and mode are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress.points, streakLength, progress.streak?.mode]);
  if (!card) return null;
  const title =
    card.kind === 'level'
      ? t('points.milestone.level', { level: card.level })
      : t(card.mode === 'weekly' ? 'points.milestone.weeks' : 'points.milestone.days', {
          count: card.length,
        });
  const body =
    card.kind === 'level'
      ? t('points.milestone.levelBody')
      : t(card.mode === 'weekly' ? 'points.milestone.weeksBody' : 'points.milestone.daysBody');
  return (
    <section className="milestone" role="status" aria-labelledby="milestone-title">
      <svg className="milestone-mark" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="8" />
        <circle className="milestone-point" cx="12" cy="4" r="2" />
      </svg>
      <h2 id="milestone-title" className="font-display text-prompt">
        {title}
      </h2>
      <p className="milestone-body">{body}</p>
      <Button
        variant="secondary"
        onClick={() => {
          setCard(null);
        }}
      >
        {t('points.milestone.close')}
      </Button>
    </section>
  );
}

/** The streak in words, for the Week screen: never a count of what was missed. */
export function streakWords(progress: Progress, t: TFunction): string | null {
  const s = progress.streak;
  if (!s) return null;
  const weekly = s.mode === 'weekly';
  if (s.current === 0) return t(weekly ? 'points.streak.freshWeek' : 'points.streak.freshDay');
  const now = t(weekly ? 'points.streak.weeks' : 'points.streak.days', { count: s.current });
  return s.best > s.current
    ? `${now} · ${t(weekly ? 'points.streak.bestWeeks' : 'points.streak.bestDays', { count: s.best })}`
    : now;
}

/** Level, points and the best streak, for Me: facts, set as data. */
export function ProgressFacts({ progress }: { progress: Progress }) {
  const { t, i18n } = useTranslation();
  const s = progress.streak;
  const best =
    s && s.best > 0
      ? t(s.mode === 'weekly' ? 'points.streak.weeks' : 'points.streak.days', { count: s.best })
      : null;
  return (
    <section className="me-section" aria-labelledby="me-progress">
      <h2 id="me-progress" className="font-display text-prompt">
        {t('points.me.title')}
      </h2>
      <dl className="progress-facts">
        <div>
          <dt>{t('points.me.level')}</dt>
          <dd>{progress.level.level}</dd>
        </div>
        <div>
          <dt>{t('points.me.points')}</dt>
          <dd>{new Intl.NumberFormat(i18n.language).format(progress.points)}</dd>
        </div>
        {best && (
          <div>
            <dt>{t('points.me.streak')}</dt>
            <dd>{best}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
