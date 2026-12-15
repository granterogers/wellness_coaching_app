import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from 'i18next';
import type { InviteOutcome } from './invite';

const inviteClient = vi.fn<(input: unknown) => Promise<InviteOutcome>>();
vi.mock('./invite', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./invite')>()),
  inviteClient: (input: unknown) => inviteClient(input),
}));
const signOut = vi.fn();
vi.mock('@/adapters/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/adapters/auth')>()),
  signOut: (after: unknown) => {
    signOut(after);
    return Promise.resolve();
  },
}));

const { InviteForm } = await import('./InviteForm');
const { toCoachSignIn } = await import('./CoachGate');

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

/** The form's own result line (each text field also keeps an alert region for its error). */
function result(role: 'status' | 'alert') {
  const found = screen.getAllByRole(role).filter((e) => e.classList.contains('invite-result'));
  expect(found).toHaveLength(1);
  return found[0];
}

async function fill(name: string, email: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Name'), name);
  await user.type(screen.getByLabelText('Email'), email);
  return user;
}

describe('InviteForm', () => {
  it('sends a tidy invite and clears the form when the email went', async () => {
    inviteClient.mockResolvedValue({ kind: 'invited', email: 'sent' });
    render(<InviteForm />);
    const user = await fill('  Ana   Ruiz ', ' Ana@Example.com ');
    await user.click(screen.getByRole('radio', { name: 'Español' }));
    await user.selectOptions(screen.getByLabelText('Time zone'), 'Europe/Madrid');
    await user.click(screen.getByRole('button', { name: 'Invite' }));

    expect(inviteClient).toHaveBeenCalledWith({
      fullName: 'Ana Ruiz',
      email: 'ana@example.com',
      locale: 'es',
      timezone: 'Europe/Madrid',
    });
    await vi.waitFor(() => {
      expect(result('status')).toHaveTextContent('Invite sent to Ana Ruiz.');
    });
    expect(result('alert')).toBeEmptyDOMElement();
    expect(screen.getByLabelText('Name')).toHaveValue('');
    expect(screen.getByLabelText('Email')).toHaveValue('');
    expect(screen.getByLabelText('Name')).toHaveFocus();
    // The next person starts from the defaults, not from Ana's language and time zone.
    expect(screen.getByRole('radio', { name: 'English' })).toBeChecked();
    expect(screen.getByLabelText('Time zone')).toHaveValue('Europe/London');
    // The old answer goes once the coach starts on the next person.
    await user.type(screen.getByLabelText('Name'), 'B');
    expect(result('status')).toBeEmptyDOMElement();
  });

  it('defaults to English and London', () => {
    render(<InviteForm />);
    expect(screen.getByRole('radio', { name: 'English' })).toBeChecked();
    expect(screen.getByLabelText('Time zone')).toHaveValue('Europe/London');
  });

  it('checks the name, then the email, before sending anything', async () => {
    render(<InviteForm />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription('Add the client’s name.');
    expect(screen.getByLabelText('Name')).toHaveFocus();

    await user.type(screen.getByLabelText('Name'), 'Ana');
    await user.type(screen.getByLabelText('Email'), 'ana@');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(
      'That email address looks incomplete.',
    );
    expect(screen.getByLabelText('Email')).toHaveFocus();
    expect(inviteClient).not.toHaveBeenCalled();
  });

  it('keeps the details and alerts when the email did not go', async () => {
    inviteClient.mockResolvedValue({ kind: 'resent', email: 'failed' });
    render(<InviteForm />);
    const user = await fill('Ana', 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await vi.waitFor(() => {
      expect(result('alert')).toHaveTextContent('Ana is invited, but the email didn’t send.');
    });
    expect(result('status')).toBeEmptyDOMElement();
    expect(screen.getByLabelText('Email')).toHaveValue('ana@example.com');
  });

  it.each([
    [{ kind: 'refused', reason: 'active' }, 'ana@example.com is already one of your clients.'],
    [
      { kind: 'refused', reason: 'linked_elsewhere' },
      'ana@example.com is already working with another coach.',
    ],
    [{ kind: 'refused', reason: 'ended' }, 'Coaching with ana@example.com has ended'],
    [{ kind: 'refused', reason: 'not_client' }, 'ana@example.com belongs to a coach account'],
    [{ kind: 'invalid' }, 'The invite couldn’t be saved.'],
    [{ kind: 'unknown' }, 'No answer yet, so it may or may not have gone through.'],
    [{ kind: 'offline' }, 'We couldn’t connect.'],
    [{ kind: 'error' }, 'The invite didn’t go through.'],
  ] as const)('explains %o', async (outcome, text) => {
    inviteClient.mockResolvedValue(outcome);
    render(<InviteForm />);
    const user = await fill('Ana', 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await vi.waitFor(() => {
      expect(result('alert')).toHaveTextContent(text);
    });
    expect(screen.getByLabelText('Name')).toHaveValue('Ana');
  });

  it('signs out and returns to coach sign-in when the session has gone', async () => {
    inviteClient.mockResolvedValue({ kind: 'signed-out' });
    render(<InviteForm />);
    const user = await fill('Ana', 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await vi.waitFor(() => {
      expect(signOut).toHaveBeenCalledOnce();
    });
    expect(signOut).toHaveBeenCalledWith(toCoachSignIn);
    expect(result('alert')).toBeEmptyDOMElement();
  });

  it('sends once however often Invite is pressed', async () => {
    let finish: (o: InviteOutcome) => void = () => undefined;
    inviteClient.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(<InviteForm />);
    const user = await fill('Ana', 'ana@example.com');
    const button = screen.getByRole('button', { name: 'Invite' });
    await user.click(button);
    await user.click(button);
    expect(inviteClient).toHaveBeenCalledOnce();
    finish({ kind: 'invited', email: 'sent' });
    await vi.waitFor(() => {
      expect(result('status')).toHaveTextContent('Invite sent to Ana.');
    });
  });

  it('puts focus back where the coach can act after an answer', async () => {
    inviteClient.mockResolvedValue({ kind: 'refused', reason: 'active' });
    render(<InviteForm />);
    const user = await fill('Ana', 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    // A refusal is about the address.
    await vi.waitFor(() => {
      expect(screen.getByLabelText('Email')).toHaveFocus();
    });
    inviteClient.mockResolvedValue({ kind: 'offline' });
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    // Offline: trying again is the next step.
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: 'Invite' })).toHaveFocus();
    });
  });

  it('announces the same message again by emptying the region while sending', async () => {
    let finish: (o: InviteOutcome) => void = () => undefined;
    inviteClient.mockResolvedValueOnce({ kind: 'offline' });
    render(<InviteForm />);
    const user = await fill('Ana', 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await vi.waitFor(() => {
      expect(result('alert')).toHaveTextContent('We couldn’t connect.');
    });
    inviteClient.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(result('alert')).toBeEmptyDOMElement();
    finish({ kind: 'offline' });
    await vi.waitFor(() => {
      expect(result('alert')).toHaveTextContent('We couldn’t connect.');
    });
  });

  it('says when the saved name and language were kept, and uses the saved name', async () => {
    inviteClient.mockResolvedValue({ kind: 'resent', email: 'sent', name: 'Ana María Ruiz', locale: 'es' });
    render(<InviteForm />);
    const user = await fill('Ana', 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await vi.waitFor(() => {
      expect(result('status')).toHaveTextContent(
        'Invite sent again to Ana María Ruiz. They’ve signed in before, so their saved name and language were kept.',
      );
    });
  });

  it('says nothing extra when the server used what the coach typed', async () => {
    inviteClient.mockResolvedValue({ kind: 'invited', email: 'sent', name: 'Ana', locale: 'en' });
    render(<InviteForm />);
    const user = await fill('Ana', 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await vi.waitFor(() => {
      expect(result('status')).toHaveTextContent(/^Invite sent to Ana\.$/);
    });
  });

  it('stops the name at the length the server accepts', () => {
    render(<InviteForm />);
    expect(screen.getByLabelText('Name')).toHaveAttribute('maxLength', '120');
    expect(screen.getByLabelText('Email')).toHaveAttribute('maxLength', '254');
  });

  it('clears an old answer when the next submit fails its own checks', async () => {
    inviteClient.mockResolvedValue({ kind: 'invited', email: 'sent' });
    render(<InviteForm />);
    const user = await fill('Ana', 'ana@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await vi.waitFor(() => {
      expect(result('status')).toHaveTextContent('Invite sent to Ana.');
    });
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(result('status')).toBeEmptyDOMElement();
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription('Add the client’s name.');
  });
});
