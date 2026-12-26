import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { PracticeCard } from './PracticeCard';
import { Segmented } from './Segmented';
import { EmptyState, ErrorState, Skeleton } from './States';
import { TextField } from './TextField';

describe('Button', () => {
  it('is disabled while loading even when the caller passes disabled={false}', () => {
    const onClick = vi.fn();
    render(
      <Button disabled={false} loading onClick={onClick}>
        Verify
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Verify' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('is enabled by default, disabled on request, and never submits a form by accident', () => {
    const { rerender } = render(<Button>Go</Button>);
    expect(screen.getByRole('button', { name: 'Go' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Go' })).toHaveAttribute('type', 'button');
    rerender(<Button disabled>Go</Button>);
    expect(screen.getByRole('button', { name: 'Go' })).toBeDisabled();
  });
});

describe('Segmented', () => {
  const options = [
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
    { value: 'device', label: 'Device' },
  ] as const;

  it('is a named radio group with one checked option', () => {
    render(<Segmented label="Theme" options={[...options]} value="dark" onChange={() => {}} />);
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Light' })).not.toBeChecked();
  });

  it('moves with the arrow keys and is a single Tab stop', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <>
        <Segmented label="Theme" options={[...options]} value="light" onChange={onChange} />
        <button type="button">after</button>
      </>,
    );
    await user.tab();
    expect(screen.getByRole('radio', { name: 'Light' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('dark');
    await user.tab();
    expect(screen.getByRole('button', { name: 'after' })).toHaveFocus();
  });

  it('two groups on one page do not share a radio name', () => {
    render(
      <>
        <Segmented label="A" options={[...options]} value="light" onChange={() => {}} />
        <Segmented label="B" options={[...options]} value="dark" onChange={() => {}} />
      </>,
    );
    const names = new Set(screen.getAllByRole('radio').map((r) => r.getAttribute('name')));
    expect(names.size).toBe(2);
  });
});

describe('TextField', () => {
  it('links its label and hint', () => {
    render(<TextField label="Code" hint="6 digits" />);
    const input = screen.getByLabelText('Code');
    expect(input).toHaveAccessibleDescription('6 digits');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('shows the error instead of the hint and marks the field invalid', () => {
    render(<TextField label="Code" hint="6 digits" error="That code didn’t work" />);
    const input = screen.getByLabelText('Code');
    expect(input).toHaveAccessibleDescription('That code didn’t work');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('an empty error falls back to the hint, and describedby never points at nothing', () => {
    render(<TextField label="Code" hint="6 digits" error="" />);
    expect(screen.getByLabelText('Code')).toHaveAccessibleDescription('6 digits');
    render(<TextField label="Name" error="" />);
    expect(screen.getByLabelText('Name')).not.toHaveAttribute('aria-describedby');
  });

  it('keeps the label link when the caller passes its own id', () => {
    render(<TextField label="Email" id="email" />);
    expect(screen.getByLabelText('Email')).toHaveAttribute('id', 'email');
  });

  it('adds its message to the caller’s describedby, class and invalid flag instead of dropping them', () => {
    render(
      <>
        <p id="timer">Resend in 30 seconds</p>
        <TextField label="Code" hint="6 digits" aria-describedby="timer" className="otp" />
        <TextField label="Server" aria-invalid />
      </>,
    );
    const code = screen.getByLabelText('Code');
    expect(code).toHaveAccessibleDescription('Resend in 30 seconds 6 digits');
    expect(code).toHaveClass('field-input', 'otp');
    expect(screen.getByLabelText('Server')).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('States', () => {
  it('the skeleton announces its text through the live region', () => {
    render(<Skeleton label="Loading your practices" />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading your practices');
  });

  it('the error state’s retry calls back', () => {
    const onRetry = vi.fn();
    render(
      <ErrorState
        title="Couldn’t load"
        body="Check your connection"
        retryLabel="Try again"
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('a full-screen error state titles the page', () => {
    render(
      <ErrorState heading title="Couldn’t open" body="Try again" retryLabel="Try again" onRetry={vi.fn()} />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Couldn’t open' })).toBeInTheDocument();
  });

  it('the empty state has copy and a decorative orbit', () => {
    render(<EmptyState title="Nothing planned today" />);
    expect(screen.getByText('Nothing planned today')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('the empty state leaves out its orbit where the screen already shows one', () => {
    const { container } = render(<EmptyState title="Nothing planned today" illustration={false} />);
    expect(screen.getByText('Nothing planned today')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
    const { container: withOrbit } = render(<EmptyState title="Rest" />);
    expect(withOrbit.querySelector('svg')).not.toBeNull();
  });
});

describe('PracticeCard', () => {
  it('carries done in aria-pressed and keeps the same accessible name', () => {
    const { rerender } = render(
      <PracticeCard type="yoga" tickLabel="Done: Yoga" title="Yoga" detail="20 minutes" done={false} />,
    );
    const card = screen.getByRole('button', { name: 'Done: Yoga' });
    const open = screen.getByRole('button', { name: /^Yoga/ });
    const openName = open.textContent;
    expect(card).toHaveAttribute('aria-pressed', 'false');
    rerender(<PracticeCard type="yoga" tickLabel="Done: Yoga" title="Yoga" detail="20 minutes" done />);
    expect(card).toHaveAttribute('aria-pressed', 'true');
    // The tick keeps its name, and the card's own button keeps what it shows.
    expect(card).toHaveAccessibleName('Done: Yoga');
    expect(open.textContent).toBe(openName);
  });

  it('toggles on tap, and not when disabled', () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <PracticeCard
        type="yoga"
        tickLabel="Done: Yoga"
        title="Yoga"
        detail="20 minutes"
        done={false}
        onToggle={onToggle}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Done: Yoga' }));
    expect(onToggle).toHaveBeenCalledOnce();
    rerender(
      <PracticeCard
        type="yoga"
        tickLabel="Done: Yoga"
        title="Yoga"
        detail="20 minutes"
        done={false}
        onToggle={onToggle}
        disabled
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Done: Yoga' }));
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('shows the queued note only with its label', () => {
    render(
      <PracticeCard
        type="yoga"
        tickLabel="Done: Yoga"
        title="Yoga"
        detail="20 minutes"
        done
        queued
        queuedLabel="Saved on this device"
      />,
    );
    expect(screen.getByText(/Saved on this device/)).toBeInTheDocument();
  });

  it('ticking offline keeps the name; the queued note is the description', () => {
    const { rerender } = render(
      <PracticeCard type="yoga" tickLabel="Done: Yoga" title="Yoga" detail="20 minutes" done={false} />,
    );
    const exactName = 'Done: Yoga';
    const card = screen.getByRole('button', { name: exactName });
    expect(card).not.toHaveAttribute('aria-describedby');
    rerender(
      <PracticeCard
        type="yoga"
        tickLabel="Done: Yoga"
        title="Yoga"
        detail="20 minutes"
        done
        queued
        queuedLabel="Saved on this device"
      />,
    );
    expect(card).toHaveAccessibleName(exactName);
    expect(card).toHaveAccessibleDescription('Saved on this device');
    // The note sits inside the card's own button: it stays out of that button's name too.
    const open = screen.getByRole('button', { name: /^Yoga/ });
    expect(open).toHaveAccessibleName('Yoga, 20 minutes');
    expect(open).toHaveAccessibleDescription('Saved on this device');
  });
});
