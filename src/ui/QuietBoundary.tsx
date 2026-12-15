import { Component, type ReactNode } from 'react';

/**
 * Shows nothing in place of children that failed to render or load (a lazy chunk that couldn't
 * be fetched offline, say), so an optional extra never takes the whole screen down with it.
 */
export class QuietBoundary extends Component<
  { children: ReactNode; onError?: () => void },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.onError?.();
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
