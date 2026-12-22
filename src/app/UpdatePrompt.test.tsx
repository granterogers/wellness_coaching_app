import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { UpdatePrompt } from './UpdatePrompt';

describe('UpdatePrompt', () => {
  it('stays empty until a version is waiting, then applies it once on Refresh', async () => {
    render(<UpdatePrompt />);
    expect(screen.queryByRole('button')).toBeNull();
    const apply = vi.fn();
    act(() => {
      window.dispatchEvent(new CustomEvent('gr:update-ready', { detail: { apply } }));
    });
    expect(screen.getByRole('status')).toHaveTextContent(/fresh version|versión nueva/i);
    const refresh = screen.getByRole('button', { name: /refresh|actualizar/i });
    await userEvent.click(refresh);
    await userEvent.click(refresh);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(refresh).toBeDisabled();
  });
});
