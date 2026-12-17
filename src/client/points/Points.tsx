import { useEffect, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { webHaptics } from '@/adapters/haptics';
import { newMilestones, type Milestone } from '@/shared/points';
import { levelBand, streakPhrase, type Progress } from '@/shared/progress';
import { Button } from '@/ui/Button';
import { saveSeenMilestones, seenMilestones } from './data';

/** The card waits for the orbit's fill (600 ms after a 90 ms start). */
export const CARD_DELAY_MS = 700;
/** How long "+20" stays beside the points after they rise. */
export const GAINED_MS = 2400;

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
    if (before === null || progress.points === before) return;
    setGained(progress.points > before ? { amount: progress.points - before, key: Date.now() } : null);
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
  const format = new Intl.NumberFormat(i18n.language);
  const points = format.format(progress.points);
  return (
    <p tabIndex={-1} className="points-line">
      <span className="points-total">
        {t('points.line', { level: progress.level.level, points, count: progress.points })}
        {gained && (
          <span key={gained.key} className="points-gained" aria-hidden="true">
            {t('points.gainedShort', { count: gained.amount })}
          </span>
        )}
      </span>
      {/* The total changes with every rise, so two "+10" in a row are both announced. */}
      <span className="sr-only" aria-live="polite">
        {gained ? t('points.gained', { count: gained.amount, total: points }) : ''}
      </span>
    </p>
  );
}

/**
 * A card for a level or streak mark reached and never shown on this device. Each shows once ever;
 * several reached at once (a first open, a night offline) show as the latest. A card counts as
 * shown only once it has appeared, so leaving Today before then keeps it for next time.
 */
export function MilestoneCard({ progress, onClose }: { progress: Progress; onClose?: () => void }) {
  const { t } = useTranslation();
  const [card, setCard] = useState<Milestone | null>(null);
  const streakLength = progress.streak?.current ?? 0;
  useEffect(() => {
    const { cards, seen } = newMilestones(
      { points: progress.points, streak: progress.streak },
      seenMilestones(),
    );
    const latest = cards.at(-1);
    if (!latest) return;
    // After the orbit has filled (design direction: the point lights, then the ring fills).
    const timer = setTimeout(() => {
      saveSeenMilestones(seen);
      setCard(latest);
      webHaptics.tick();
    }, CARD_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
    // The streak object is new on every render; its length and mode are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress.points, streakLength, progress.streak?.mode]);
  const title = card ? milestoneTitle(card, t) : '';
  return (
    <>
      {/* Always mounted, so the card's arrival is announced (a live region added with its text
          often isn't). */}
      <p className="sr-only" aria-live="polite">
        {title}
      </p>
      {card && (
        <section className="milestone" aria-labelledby="milestone-title">
          <svg className="milestone-mark" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="8" />
            <circle className="milestone-halo" cx="12" cy="4" r="3.5" />
            <circle className="milestone-point" cx="12" cy="4" r="2" />
          </svg>
          <h2 id="milestone-title" className="font-display text-title">
            {title}
          </h2>
          <p className="milestone-body">{milestoneBody(card, t)}</p>
          <Button
            variant="secondary"
            onClick={() => {
              setCard(null);
              onClose?.();
            }}
          >
            {t('points.milestone.close')}
          </Button>
        </section>
      )}
    </>
  );
}

function milestoneTitle(card: Milestone, t: TFunction): string {
  if (card.kind === 'level') return t('points.milestone.level', { level: card.level });
  return t(card.mode === 'weekly' ? 'points.milestone.weeks' : 'points.milestone.days', {
    count: card.length,
  });
}

function milestoneBody(card: Milestone, t: TFunction): string {
  if (card.kind === 'level') return t(`points.milestone.levelBody${levelBand(card.level)}`);
  return t(card.mode === 'weekly' ? 'points.milestone.weeksBody' : 'points.milestone.daysBody');
}

/** The streak in words, for the Week screen: never a count of what was missed. */
export function streakWords(progress: Progress, t: TFunction): string | null {
  const phrase = streakPhrase(progress.streak);
  if (!phrase) return null;
  if (phrase.kind === 'fresh') return t(phrase.weekly ? 'points.streak.freshWeek' : 'points.streak.freshDay');
  return t(phrase.weekly ? 'points.streak.weeks' : 'points.streak.days', { count: phrase.current });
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
