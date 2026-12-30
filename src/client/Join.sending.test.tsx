import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from 'i18next';

// Android in a browser: sign-in opens on the email step.
vi.mock('@/shared/join', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/join')>()),
  joinPlatform: () => 'other',
}));
vi.mock('react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/adapters/auth', () => ({ sendCode: vi.fn(), verifyCode: vi.fn(), signOut: vi.fn() }));

const { Join } = await import('./Join');
const auth = await import('@/adapters/auth');

beforeEach(async () => {
  sessionStorage.clear();
  vi.mocked(auth.sendCode).mockReset();
  window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
  await i18n.changeLanguage('en');
});

describe('Join: one code per send', () => {
  it('two submits in the same moment ask for one code (the drawn page’s held Send after hydration)', async () => {
    let finish: (v: 'sent') => void = () => undefined;
    vi.mocked(auth.sendCode).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<Join />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.com' } });
    const form = screen.getByLabelText('Email').closest('form');
    if (!form) throw new Error('no form');
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(auth.sendCode).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish('sent');
      await Promise.resolve();
    });
    expect(auth.sendCode).toHaveBeenCalledTimes(1);
  });
});
