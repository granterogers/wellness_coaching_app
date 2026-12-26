import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from 'i18next';
import type { Guide } from '@/shared/guide';

const chime = vi.fn<() => void>();
vi.mock('@/adapters/chime', () => ({
  chime: () => {
    chime();
  },
  prepareChime: vi.fn(),
}));
const released = vi.fn();
const holdScreen = vi.fn(() => released);
vi.mock('@/adapters/wakeLock', () => ({ holdScreen: () => holdScreen() }));
const loadRecording = vi.fn<(...a: unknown[]) => Promise<unknown>>();
vi.mock('./recording', () => ({
  loadRecording: (...a: unknown[]): unknown => loadRecording(...a),
}));

const { BreathPacer, Countdown, RecordingPlayer, Benefits } = await import('./Guide');

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'] });
  chime.mockClear();
  holdScreen.mockClear();
  released.mockClear();
  loadRecording.mockReset();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  vi.useRealTimers();
});

const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe('BreathPacer', () => {
  it('says the pattern, then paces each phase, skipping a hold of none', () => {
    render(<BreathPacer pattern={[4, 0, 6, 0]} minutes={1} title="Calm" />);
    expect(screen.getByText('Breathe in 4 · Breathe out 6')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start Calm' }));
    wait(200);
    expect(screen.getByText('Breathe in')).toBeInTheDocument();
    expect(screen.getByText('Breath 1 of 6')).toBeInTheDocument();
    wait(4000);
    expect(screen.getByText('Breathe out')).toBeInTheDocument();
    expect(holdScreen).toHaveBeenCalledOnce();
  });

  it('pauses without losing its place, and ends with a chime after its breaths', () => {
    render(<BreathPacer pattern={[2, 0, 2, 0]} minutes={null} title="Calm" autostart />);
    wait(3000); // into the first out-breath
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(released).toHaveBeenCalledOnce();
    wait(60_000); // paused: time doesn't run
    fireEvent.click(screen.getByRole('button', { name: /Carry on/ }));
    wait(200);
    expect(screen.getByText('Breathe out')).toBeInTheDocument();
    wait(10 * 4000);
    expect(screen.getByText('10 breaths. Well done.')).toBeInTheDocument();
    expect(chime).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: /Start again/ })).toBeInTheDocument();
  });
});

describe('Countdown', () => {
  it('counts the practice down, announcing a minute at a time, and chimes at the end', () => {
    render(<Countdown minutes={2} title="Plank" />);
    expect(screen.getByText('2:00 left')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start Plank' }));
    wait(30_000);
    expect(screen.getByText('1:30')).toBeInTheDocument();
    expect(screen.getByText('2:00 left')).toBeInTheDocument(); // announced by the minute
    wait(90_000);
    expect(screen.getByText('That’s your time. Well done.')).toBeInTheDocument();
    expect(chime).toHaveBeenCalledOnce();
  });

  it('starts again from the top after a pause', () => {
    render(<Countdown minutes={1} title="Plank" autostart />);
    wait(20_000);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByText('0:40 left')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByText('1:00 left')).toBeInTheDocument();
  });
});

describe('RecordingPlayer', () => {
  it('fetches the recording only when asked, then plays it from the device', async () => {
    loadRecording.mockResolvedValue({ kind: 'ready', url: 'blob:x' });
    URL.revokeObjectURL = vi.fn();
    const { container } = render(<RecordingPlayer practiceId="p1" audioPath="c/a.mp3" title="Nidra" />);
    expect(loadRecording).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Listen: Nidra' }));
    expect(screen.getByText('Getting the recording…')).toBeInTheDocument();
    await act(async () => {
      await Promise.resolve();
    });
    expect(loadRecording).toHaveBeenCalledWith('p1', 'c/a.mp3');
    expect(container.querySelector('audio')?.getAttribute('src')).toBe('blob:x');
  });

  it('says why when it can’t, and tries again', async () => {
    loadRecording.mockResolvedValueOnce({ kind: 'offline' }).mockResolvedValueOnce({ kind: 'failed' });
    render(<RecordingPlayer practiceId="p1" audioPath="c/a.mp3" title="Nidra" autostart />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('The recording needs a connection to load.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('The recording didn’t load. Try again in a moment.')).toBeInTheDocument();
  });

  it('shows nothing when there is no recording to hear', async () => {
    loadRecording.mockResolvedValue({ kind: 'none' });
    const { container } = render(
      <RecordingPlayer practiceId="p1" audioPath="c/a.mp3" title="Nidra" autostart />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Benefits', () => {
  const guide: Guide = {
    illustration: null,
    daypart: null,
    timer: null,
    breath: null,
    benefits_en: 'Slower breathing calms the heart.',
    benefits_es: '',
    research: [{ title: 'A study', url: 'https://example.test/s' }],
    audio_path: null,
  };

  it('says why it helps and links each study in a new tab', () => {
    render(<Benefits guide={guide} language="en" />);
    expect(screen.getByText('Slower breathing calms the heart.')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'A study (opens in a new tab)' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('falls back to English when there is no Spanish, and shows nothing when there is neither', () => {
    render(<Benefits guide={guide} language="es" />);
    expect(screen.getByText('Slower breathing calms the heart.')).toBeInTheDocument();
    const { container } = render(
      <Benefits guide={{ ...guide, benefits_en: '', research: [] }} language="en" />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
