import type { ReactNode } from 'react';
import { Button } from './Button';
import { OrbitDay } from './Orbit';

/** Brand-tone loading placeholder (1.6 s shimmer; static under reduced motion). */
export function Skeleton({ lines = 2, label }: { lines?: number; label: string }) {
  return (
    <div className="skeleton" role="status">
      {/* Live regions announce their content, not an aria-label. */}
      <span className="sr-only">{label}</span>
      <span className="skeleton-block skeleton-tall" aria-hidden="true" />
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="skeleton-block" aria-hidden="true" />
      ))}
    </div>
  );
}

/** Real copy plus a line illustration (an empty orbit), never a blank screen. */
/** `illustration={false}` where the screen already shows an orbit (Today's empty day), so two rings don't stack. */
export function EmptyState({
  title,
  body,
  action,
  illustration = true,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
  illustration?: boolean;
}) {
  return (
    <div className="state">
      {illustration && <OrbitDay day={{ practices: [] }} label="" size="mini" />}
      <p className="state-title">{title}</p>
      {body && <p className="state-body">{body}</p>}
      {action}
    </div>
  );
}

/**
 * Calm copy and a retry; never alarming, never red. The retry is required: no dead buttons.
 * `heading`: the state is the whole screen, so its title is the page's h1.
 */
export function ErrorState({
  title,
  body,
  retryLabel,
  onRetry,
  heading = false,
}: {
  title: string;
  body: string;
  retryLabel: string;
  onRetry: () => void;
  heading?: boolean;
}) {
  const Title = heading ? 'h1' : 'p';
  return (
    <div className="state" role="alert">
      <Title className="state-title">{title}</Title>
      <p className="state-body">{body}</p>
      <Button variant="secondary" onClick={onRetry}>
        {retryLabel}
      </Button>
    </div>
  );
}

/** Shown while writes wait in the offline queue. */
export function OfflineBadge({ label }: { label: string }) {
  return (
    <p className="offline" role="status">
      <span className="offline-dot" aria-hidden="true" />
      {label}
    </p>
  );
}
