// The points parts of Today, Week and Me, loaded after the first paint so the rules and their
// copy stay out of the initial bundle. Each renders nothing until the history has loaded.
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { progressOf, todayRow } from '@/shared/progress';
import type { LocalDate } from '@/shared/time';
import type { TodayView } from '@/shared/today';
import { usePoints } from './data';
import { glowOf, MilestoneCard, PointsLine, ProgressFacts, streakWords } from './Points';

/** Under Today's orbit: level and points (today's row as it stands on this device), any new card. */
export function TodayPoints({
  day,
  view,
  onGlow,
}: {
  day: LocalDate;
  view: TodayView;
  onGlow: (glow: number) => void;
}) {
  const data = usePoints().data ?? null;
  const progress = data
    ? progressOf(
        data.days,
        data.reflectionWeeks,
        data.startedOn,
        data.today,
        data.settings,
        data.today === day
          ? todayRow(
              day,
              view,
              data.days.find((d) => d.day === day),
            )
          : undefined,
      )
    : null;
  const glow = progress ? glowOf(progress) : null;
  useEffect(() => {
    if (glow !== null) onGlow(glow);
  }, [glow, onGlow]);
  if (!progress) return null;
  return (
    <>
      <PointsLine progress={progress} />
      <MilestoneCard progress={progress} />
    </>
  );
}

/** The streak in words, on Week. */
export function WeekStreak() {
  const { t } = useTranslation();
  const data = usePoints().data;
  if (!data) return null;
  const words = streakWords(
    progressOf(data.days, data.reflectionWeeks, data.startedOn, data.today, data.settings),
    t,
  );
  return words ? <p className="week-streak">{words}</p> : null;
}

/** Level, points and best streak, on Me. */
export function MeProgress() {
  const data = usePoints().data;
  if (!data) return null;
  return (
    <ProgressFacts
      progress={progressOf(data.days, data.reflectionWeeks, data.startedOn, data.today, data.settings)}
    />
  );
}
