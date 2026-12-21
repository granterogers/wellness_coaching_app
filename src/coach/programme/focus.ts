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
    const el = wanted === null ? undefined : targets.get(wanted);
    if (el && wanted !== null) {
      el.focus();
      focused = { key: wanted, el };
      wanted = null;
    }
  };
  return {
    /** A callback ref that registers the element under `key`. */
    target: (key: string) => (el: HTMLElement | null) => {
      if (!el) {
        if (targets.get(key)?.isConnected === false) targets.delete(key);
        return;
      }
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
