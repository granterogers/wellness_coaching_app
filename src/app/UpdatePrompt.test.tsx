import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import '@/i18n';
import { UpdatePrompt } from './UpdatePrompt';
import { announceUpdate } from './update';

describe('UpdatePrompt', () => {
  it('stays empty until a version is waiting, then applies it once on Refresh', async () => {
    const { unmount } = render(<UpdatePrompt />);
    expect(screen.queryByRole('button')).toBeNull();
    const apply = vi.fn();
    act(() => {
      announceUpdate(apply);
    });
    expect(screen.getByText(/fresh version|versión nueva/i)).toBeVisible();
    const refresh = screen.getByRole('button', { name: /refresh|actualizar/i });
    await userEvent.click(refresh);
    await userEvent.click(refresh);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(refresh).toBeDisabled();

    // A newer version replaces the one being applied: Refresh works again, for the newer one.
    const newer = vi.fn();
    act(() => {
      announceUpdate(newer);
    });
    await userEvent.click(screen.getByRole('button', { name: /refresh|actualizar/i }));
    expect(newer).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('shows a version announced before it mounted, and Later hides it until the next one', async () => {
    const first = vi.fn();
    announceUpdate(first);
    render(<UpdatePrompt />);
    await userEvent.click(screen.getByRole('button', { name: /later|más tarde/i }));
    expect(screen.queryByRole('button')).toBeNull();
    expect(first).not.toHaveBeenCalled();
    act(() => {
      announceUpdate(vi.fn());
    });
    expect(screen.getByRole('button', { name: /refresh|actualizar/i })).toBeVisible();
  });

  it('draws nothing on its first render, so a page drawn at build is adopted as it is, then shows a waiting version', () => {
    // Sign-in drawn at build (DECISIONS 2026-12-29): no version was waiting there, whatever is
    // waiting in this window (earlier tests left one).
    announceUpdate(vi.fn());
    const drawn = renderToString(<UpdatePrompt />);
    expect(drawn).toBe('<div class="snackbar-slot update-slot" aria-live="polite"></div>');
    const container = document.createElement('div');
    container.innerHTML = drawn;
    document.body.append(container);
    const problems: unknown[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      problems.push(args.map(String).join(' '));
    });
    let root: Root | undefined;
    act(() => {
      root = hydrateRoot(container, <UpdatePrompt />, {
        onRecoverableError: (error) => problems.push(error),
      });
    });
    errors.mockRestore();
    expect(problems).toEqual([]);
    expect(screen.getByRole('button', { name: /refresh|actualizar/i })).toBeVisible();
    act(() => {
      root?.unmount();
    });
    container.remove();
  });
});
