/**
 * A textarea that grows to show what it holds (up to its CSS max), so a long draft is read whole
 * rather than scrolled inside a small box. Browsers with `field-sizing: content` do this in CSS;
 * the rest get the height from `scrollHeight`, on mount and on each input.
 */
const SIZES_ITSELF = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');

function fit(el: HTMLTextAreaElement) {
  el.style.blockSize = 'auto';
  el.style.blockSize = `${String(el.scrollHeight + el.offsetHeight - el.clientHeight)}px`;
}

/** A ref callback for a textarea. */
export function grow(el: HTMLTextAreaElement | null): (() => void) | undefined {
  if (!el || SIZES_ITSELF) return undefined;
  const onInput = () => {
    fit(el);
  };
  fit(el);
  el.addEventListener('input', onInput);
  return () => {
    el.removeEventListener('input', onInput);
  };
}
