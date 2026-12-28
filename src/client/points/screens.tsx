// The points parts of Today, Week and Me, loaded after the first paint so the rules and their
// copy stay out of the initial bundle. Each renders nothing until the history has loaded.
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { glowOf, laterDay, progressOf, todayRow, type Progress } from '@/shared/progress';
import { localDateIn, type LocalDate } from '@/shared/time';
import { todayView, type TodayView } from '@/shared/today';
import { useSavedToday, useWaitingWrites } from '../today/data';
import { useNow } from '../useNow';
import { usePoints } from './data';
import { saveGlow } from './glow';
import { MilestoneCard, PointsLine, ProgressFacts, streakWords } from './Points';

/** Today's list as Today shows it: passed in by Today itself, else read from this device. */
interface Live {
  day: LocalDate;
  view: TodayView;
}

/**
 * Points, level and streak, with today's row as it stands on this device (ticks, feelings and notes
 * waiting to be sent count straight away) on every screen. After midnight the history is read
 * again; meanwhile the new day is scored from what this device has.
 */
function useProgress(live?: Live): Progress | null {
  const { i18n } = useTranslation();
  const query = usePoints();
  const saved = useSavedToday().data;
  const queue = useWaitingWrites();
  const [now] = useNow();
  const data = query.data ?? null;
  const today = data ? laterDay(data.today, live?.day ?? localDateIn(now, data.timeZone)) : null;
  const behind = data !== null && today !== null && today > data.today;
  const { refetch } = query;
  useEffect(() => {
    if (behind) void refetch();
  }, [behind, refetch]);
  if (!data || !today) return null;
  const view = live
    ? live.day === today
      ? live.view
      : null
    : saved?.day === today
      ? todayView(saved.items, queue, saved.day, i18n.language)
      : null;
  const row = view
    ? todayRow(
        today,
        view,
        data.days.find((d) => d.day === today),
        queue,
      )
    : undefined;
  return progressOf(data.days, data.reflectionWeeks, data.startedOn, today, data.settings, row);
}

/** Under Today's orbit: level and points. */
export function TodayPoints({ day, view, onGlow }: Live & { onGlow: (glow: number) => void }) {
  const progress = useProgress({ day, view });
  const glow = progress ? glowOf(progress) : null;
  useEffect(() => {
    if (glow === null) return;
    onGlow(glow);
    saveGlow(glow);
  }, [glow, onGlow]);
  if (!progress) return null;
  return <PointsLine progress={progress} />;
}

/**
 * Below Today's list: a card for a new level or streak mark, where it moves no practice from under
 * a finger. "Thanks" returns focus to the points.
 */
export function TodayMilestone({ day, view }: Live) {
  const progress = useProgress({ day, view });
  if (!progress) return null;
  return (
    <MilestoneCard
      progress={progress}
      onClose={() => {
        (document.querySelector<HTMLElement>('.points-line') ?? document.querySelector('h1'))?.focus();
      }}
    />
  );
}

/** The streak in words, on Week. */
export function WeekStreak() {
  const { t } = useTranslation();
  const progress = useProgress();
  const words = progress ? streakWords(progress, t) : null;
  return words ? <p className="week-streak">{words}</p> : null;
}

/** Level, points and best streak, on Me. */
export function MeProgress() {
  const progress = useProgress();
  return progress ? <ProgressFacts progress={progress} /> : null;
}
