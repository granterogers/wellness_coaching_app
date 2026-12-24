/**
 * Focus targets by name, for focus that must land on an element a write's refetch may only just
 * bring (a new section, a new version's row). Plain closures, not refs: made once per page with
 * useState, and flushed after each render.
 */
export function focusTargets() {
  const targets = new Map<string, HTMLElement>();
  let wanted: string | null = null;
  /** The last element focused by key: if a refetch remounts it, focus follows to the new one. */
  let focused: { key: string; el: HTMLElement } | null = null;
  const flush = () => {
    // Let go of elements no longer on the page.
    for (const [key, el] of targets) if (!el.isConnected) targets.delete(key);
    if (wanted === null) return;
    const el = targets.get(wanted);
    // An element React has let go of may still be in the map: wait for the one on the page.
    if (!el?.isConnected) return;
    el.focus();
    focused = { key: wanted, el };
    wanted = null;
  };
  return {
    /** A callback ref that registers the element under `key`. */
    target: (key: string) => (el: HTMLElement | null) => {
      if (!el) return;
      targets.set(key, el);
      if (
        focused?.key === key &&
        focused.el !== el &&
        !focused.el.isConnected &&
        (document.activeElement === null || document.activeElement === document.body)
      ) {
        el.focus();
        focused = { key, el };
      }
    },
    /** Focuses `key` now, or after the render that puts it on the page. */
    focus: (key: string) => {
      wanted = key;
      flush();
    },
    flush,
  };
}
