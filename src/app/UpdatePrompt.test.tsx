import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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
    expect(screen.getByRole('status')).toHaveTextContent(/fresh version|versión nueva/i);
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
});
