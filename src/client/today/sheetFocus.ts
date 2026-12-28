/**
 * Where focus goes as one of Today's sheets opens and closes (DECISIONS 2026-12-28).
 *
 * Opening: the sheet itself takes the focus, so its focus trap holds and a screen reader names it,
 * and nothing in it is pressed by a stray Enter (on a practice already done, the first control is
 * "Not done yet"). Tab then reaches its first control.
 *
 * Closing: focus goes back to what opened the sheet. The sheets are opened from state, not from a
 * Radix trigger, so without this it is left on the page's body. Only when nothing else took it
 * first: an Undo puts focus on its tick itself, and the feeling sheet can already be open after
 * the practice's details closed.
 */
export function sheetFocus(returnFocus: () => HTMLElement | null) {
  return {
    onOpenAutoFocus: (event: Event) => {
      event.preventDefault();
      if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      const now = document.activeElement;
      if (!now || now === document.body || !now.isConnected) returnFocus()?.focus({ preventScroll: true });
    },
  };
}
