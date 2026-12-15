import { createRef, useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CodeInput } from './CodeInput';
import { TextField } from './TextField';

function Harness({
  onComplete,
  error,
  busy,
  focusKey,
}: {
  onComplete: (c: string) => void;
  error?: string;
  busy?: boolean;
  focusKey?: number;
}) {
  const [value, setValue] = useState('');
  return (
    <CodeInput
      label="6-digit code"
      hint="Check your spam"
      value={value}
      onChange={setValue}
      onComplete={onComplete}
      error={error}
      busy={busy}
      focusKey={focusKey}
    />
  );
}

describe('CodeInput', () => {
  it('cleans what is typed or pasted and completes exactly once at six digits', async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    const input = screen.getByRole('textbox', { name: '6-digit code' });
    await user.click(input);
    await user.paste('12 3-45');
    expect(input).toHaveValue('12345');
    expect(onComplete).not.toHaveBeenCalled();
    await user.keyboard('6');
    expect(input).toHaveValue('123456');
    await user.keyboard('7');
    expect(input).toHaveValue('123456');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('123456');
  });

  it('is read-only and busy while the code is being checked', () => {
    render(<Harness onComplete={() => {}} busy />);
    const input = screen.getByRole('textbox', { name: '6-digit code' });
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveAttribute('aria-busy', 'true');
    expect(input).not.toBeDisabled();
  });

  it('is described by the hint, or by the error alone once there is one, never by an empty node', () => {
    const { rerender } = render(<Harness onComplete={() => {}} />);
    const input = screen.getByRole('textbox', { name: '6-digit code' });
    expect(input).toHaveAccessibleDescription('Check your spam');
    expect(input).not.toHaveAttribute('aria-invalid');
    for (const id of (input.getAttribute('aria-describedby') ?? '').split(' ')) {
      expect(document.getElementById(id)?.textContent).not.toBe('');
    }
    rerender(<Harness onComplete={() => {}} error="That code didn’t work." />);
    expect(input).toHaveAccessibleDescription('That code didn’t work.');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('That code didn’t work.');
  });

  it('takes focus back when focusKey changes, not on first render', () => {
    const { rerender } = render(
      <>
        <Harness onComplete={() => {}} focusKey={0} />
        <button type="button">elsewhere</button>
      </>,
    );
    const input = screen.getByRole('textbox', { name: '6-digit code' });
    expect(input).not.toHaveFocus();
    screen.getByRole('button', { name: 'elsewhere' }).focus();
    rerender(
      <>
        <Harness onComplete={() => {}} focusKey={1} />
        <button type="button">elsewhere</button>
      </>,
    );
    expect(input).toHaveFocus();
  });
});

describe('CodeInput notice', () => {
  it('shows and announces a notice like an error, without marking the code invalid', () => {
    render(
      <CodeInput
        label="6-digit code"
        hint="Check your spam"
        value="123456"
        onChange={() => {}}
        onComplete={() => {}}
        notice="We couldn’t connect."
      />,
    );
    const input = screen.getByRole('textbox', { name: '6-digit code' });
    expect(input).toHaveAccessibleDescription('We couldn’t connect.');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t connect.');
    expect(screen.queryByText('Check your spam')).toBeNull();
  });

  it('leaves focus alone and gives the hint back once cleared', () => {
    const props = {
      label: '6-digit code',
      hint: 'Check your spam',
      value: '123456',
      onChange: () => {},
      onComplete: () => {},
    };
    const { rerender } = render(
      <>
        <button type="button">Elsewhere</button>
        <CodeInput {...props} />
      </>,
    );
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    rerender(
      <>
        <button type="button">Elsewhere</button>
        <CodeInput {...props} notice="We couldn’t connect." />
      </>,
    );
    expect(elsewhere).toHaveFocus();
    rerender(
      <>
        <button type="button">Elsewhere</button>
        <CodeInput {...props} />
      </>,
    );
    expect(screen.getByRole('textbox', { name: '6-digit code' })).toHaveAccessibleDescription(
      'Check your spam',
    );
  });

  it('lets an error win over a notice', () => {
    render(
      <CodeInput
        label="6-digit code"
        value=""
        onChange={() => {}}
        onComplete={() => {}}
        error="Enter all 6 digits."
        notice="We couldn’t connect."
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Enter all 6 digits.');
    expect(screen.getByRole('textbox', { name: '6-digit code' })).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('TextField ref', () => {
  it('forwards the ref to the input', () => {
    const ref = createRef<HTMLInputElement>();
    render(<TextField ref={ref} label="Email" />);
    expect(ref.current).toBe(screen.getByRole('textbox', { name: 'Email' }));
  });
});
