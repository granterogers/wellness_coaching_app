import { useLayoutEffect, useState } from 'react';

/**
 * Whether an element scrolls sideways, kept up to date as it resizes. A frame that scrolls needs
 * to take focus so it can be scrolled by keyboard (WCAG 2.1.1); one that doesn't, shouldn't.
 */
export function useOverflows() {
  // A callback ref, so the observer starts whenever the element appears (a table first rendered
  // empty gets rows later).
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const check = () => {
      setOverflows(el.scrollWidth > el.clientWidth);
    };
    const observer = new ResizeObserver(check);
    observer.observe(el);
    check();
    return () => {
      observer.disconnect();
    };
  }, [el]);
  return [ref, overflows] as const;
}
