import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * A textarea that grows to show what it holds (up to its CSS max), so a long draft is read whole
 * rather than scrolled inside a small box. Browsers with `field-sizing: content` do this in CSS;
 * the rest get the height from `scrollHeight` whenever the value changes (typed, or replaced by a
 * template) and when the box's width does.
 */
const SIZES_ITSELF = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');

function fit(el: HTMLTextAreaElement) {
  el.style.blockSize = 'auto';
  el.style.blockSize = `${String(el.scrollHeight + el.offsetHeight - el.clientHeight)}px`;
}

/** A ref for a textarea holding `value`. */
export function useGrow(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!SIZES_ITSELF && ref.current) fit(ref.current);
  }, [value]);
  useEffect(() => {
    const el = ref.current;
    if (SIZES_ITSELF || !el || typeof ResizeObserver === 'undefined') return undefined;
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit(el);
    });
    watch.observe(el);
    return () => {
      watch.disconnect();
    };
  }, []);
  return ref;
}
