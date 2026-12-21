/** The longest link set_booking_link keeps. */
export const LINK_MAX = 200;

/**
 * The coach's Calendly link as set_booking_link keeps it: trimmed, in lower case, without its query,
 * fragment or trailing slash. Null when it isn't a calendly.com scheduling link (the server checks
 * the same, and has the last word).
 */
export function normaliseBookingLink(input: string): string | null {
  const link = input
    .trim()
    .toLowerCase()
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  return link.length <= LINK_MAX && /^https:\/\/calendly\.com\/[a-z0-9_-]+(\/[a-z0-9_-]+)*$/.test(link)
    ? link
    : null;
}

/**
 * The client's own link to book: their name, email and client id filled in (Calendly's prefill
 * parameters; `utm_content` is how the sync knows who booked, whatever email they type).
 */
export function bookingUrl(
  link: string,
  who: { name: string; email: string | null; clientId: string },
): string {
  const url = new URL(link);
  if (who.name) url.searchParams.set('name', who.name);
  if (who.email) url.searchParams.set('email', who.email);
  url.searchParams.set('utm_content', who.clientId);
  return url.toString();
}
