import { createElement, type ComponentType } from 'react';

let loaded: ComponentType | null = null;
let pending: Promise<ComponentType | null> | null = null;

/**
 * Starts loading the calendar section's code (once; a failed load is asked for again next time,
 * though some browsers keep the failure until a reload) and resolves to it, or to null when it
 * can't load (offline on a first visit). The shell starts it early, so Me usually finds it ready.
 */
export function loadCalendarFeed(): Promise<ComponentType | null> {
  pending ??= import('./CalendarFeed').then(
    (m) => (loaded = m.default),
    () => {
      pending = null;
      return null;
    },
  );
  return pending;
}

/** Whether the calendar section's code is here. */
export function calendarFeedLoaded(): boolean {
  return loaded !== null;
}

/** The calendar section, once its code is here (nothing before). */
export function LoadedCalendarFeed() {
  return loaded ? createElement(loaded) : null;
}
