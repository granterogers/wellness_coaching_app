import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from 'i18next';

// An iPhone in Safari (not the Home Screen app): sign-in normally opens on the install guide.
vi.mock('@/shared/join', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/join')>()),
  joinPlatform: () => 'ios-browser',
}));
vi.mock('react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/adapters/auth', () => ({ sendCode: vi.fn(), verifyCode: vi.fn(), signOut: vi.fn() }));

const { Join } = await import('./Join');
const { DELETED_FLAG } = await import('./me/deleteAccount');

beforeEach(async () => {
  sessionStorage.clear();
  window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
  await i18n.changeLanguage('en');
});

describe('Join after deleting an account', () => {
  it('says the account is gone first, even where the install guide would open', () => {
    sessionStorage.setItem(DELETED_FLAG, '1');
    render(<Join />);
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome' })).toBeTruthy();
    const note = screen.getByText('Your account and everything in it have been deleted.');
    // Read with the email field, which takes focus.
    expect(screen.getByLabelText('Email').getAttribute('aria-describedby')).toContain(note.id);
    expect(sessionStorage.getItem(DELETED_FLAG)).toBeNull();
  });

  it('otherwise opens on the install guide, with no such note', () => {
    render(<Join />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'First, add the app to your Home Screen' }),
    ).toBeTruthy();
    expect(screen.queryByText('Your account and everything in it have been deleted.')).toBeNull();
  });
});
