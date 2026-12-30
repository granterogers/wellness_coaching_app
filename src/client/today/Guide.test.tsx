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
const forgetRecording = vi.fn<(path: string) => Promise<void>>(() => Promise.resolve());
vi.mock('./recording', () => ({
  loadRecording: (...a: unknown[]): unknown => loadRecording(...a),
  forgetRecording: (path: string) => forgetRecording(path),
}));

/** The one audio element, as far as the player uses it. */
class FakeAudio extends EventTarget {
  attrs = new Map<string, string>();
  get src() {
    return this.attrs.get('src') ?? '';
  }
  set src(v: string) {
    this.attrs.set('src', v);
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }
  currentTime = 0;
  duration = Number.NaN;
  play = vi.fn(() => {
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  pause = vi.fn(() => {
    this.dispatchEvent(new Event('pause'));
  });
}
let audio = new FakeAudio();
const unlockPlayer = vi.fn();
const revoke = vi.fn<(url: string) => void>();
const stopPlayer = vi.fn();
vi.mock('@/adapters/player', () => ({
  player: () => audio,
  unlockPlayer: () => {
    unlockPlayer();
  },
  stopPlayer: () => {
    stopPlayer();
  },
}));

const { BreathPacer, Countdown, RecordingPlayer, Benefits } = await import('./Guide');

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'] });
  chime.mockClear();
  holdScreen.mockClear();
  released.mockClear();
  loadRecording.mockReset();
  audio = new FakeAudio();
  unlockPlayer.mockClear();
  stopPlayer.mockClear();
  URL.revokeObjectURL = revoke;
  revoke.mockClear();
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
    expect(screen.getByRole('region', { name: 'Breathing guide' })).toBeInTheDocument();
  });

  it('says one breath in the singular', () => {
    render(<BreathPacer pattern={[30, 0, 30, 0]} minutes={1} title="Slow" autostart />);
    wait(60_000);
    expect(screen.getByText('1 breath. Well done.')).toBeInTheDocument();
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
    // Heard a minute at a time (said as each minute began), never seen beside the clock.
    expect(screen.getByText('2:00 left')).toHaveClass('sr-only');
    wait(30_000);
    expect(screen.getByText('1:00 left')).toHaveClass('sr-only');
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
    // From the top and running at once, focus on the main button (now Pause).
    expect(screen.getByText('1:00 left')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus();
    wait(30_000);
    expect(screen.getByText('0:30')).toBeInTheDocument();
  });

  it('names its region as a timer, not by a time', () => {
    render(<Countdown minutes={1} title="Plank" />);
    expect(screen.getByRole('region', { name: 'Timer' })).toBeInTheDocument();
  });
});

describe('RecordingPlayer', () => {
  const settle = async () => {
    await act(async () => {
      await Promise.resolve();
    });
  };

  it('fetches the recording only when asked, then plays it under its own controls', async () => {
    loadRecording.mockResolvedValue({ kind: 'ready', url: 'blob:x' });
    render(<RecordingPlayer practiceId="p1" audioPath="c/a.mp3" title="Nidra" />);
    expect(loadRecording).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: 'Listen: Nidra' });
    button.focus();
    fireEvent.click(button);
    // Within the tap, so iOS lets it play once the download arrives.
    expect(unlockPlayer).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveTextContent('Getting the recording…');
    // Busy is said on the player; the button keeps its word and its place.
    expect(screen.getByRole('region', { name: 'Recording' })).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveTextContent('Listen');
    expect(screen.getByRole('slider', { name: 'Where you are in the recording' })).toBeDisabled();
    await settle();
    expect(loadRecording).toHaveBeenCalledWith('p1', 'c/a.mp3');
    expect(audio.src).toBe('blob:x');
    expect(audio.play).toHaveBeenCalledOnce();
    // The same button, now Pause: focus never drops.
    expect(button).toHaveAccessibleName('Pause');
    expect(button).toHaveFocus();
    expect(holdScreen).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    act(() => {
      audio.duration = 1200;
      audio.dispatchEvent(new Event('loadedmetadata'));
      audio.currentTime = 65;
      audio.dispatchEvent(new Event('timeupdate'));
    });
    const track = screen.getByRole('slider', { name: 'Where you are in the recording' });
    expect(track).toHaveAttribute('aria-valuetext', '1:05 of 20:00');
    fireEvent.change(track, { target: { value: '600' } });
    expect(audio.currentTime).toBe(600);

    fireEvent.click(button);
    expect(audio.pause).toHaveBeenCalledOnce();
    expect(released).toHaveBeenCalledOnce();
    expect(button).toHaveAccessibleName('Carry on: Nidra');
  });

  it('says why when it can’t, and tries again from the same button', async () => {
    loadRecording.mockResolvedValueOnce({ kind: 'offline' }).mockResolvedValueOnce({ kind: 'failed' });
    render(<RecordingPlayer practiceId="p1" audioPath="c/a.mp3" title="Nidra" autostart />);
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent('The recording needs a connection to load.');
    const again = screen.getByRole('button', { name: 'Try again' });
    expect(again).toHaveAccessibleDescription('The recording needs a connection to load.');
    fireEvent.click(again);
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent('The recording didn’t load. Try again in a moment.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBe(again);
  });

  it('a file that won’t play says so, lets go of the screen and of the kept copy', async () => {
    loadRecording.mockResolvedValue({ kind: 'ready', url: 'blob:z' });
    render(<RecordingPlayer practiceId="p1" audioPath="c/a.mp3" title="Nidra" autostart />);
    await settle();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    act(() => {
      audio.setAttribute('src', 'blob:z');
      audio.dispatchEvent(new Event('error'));
    });
    expect(screen.getByRole('status')).toHaveTextContent('The recording didn’t load. Try again in a moment.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(released).toHaveBeenCalledOnce();
    expect(forgetRecording).toHaveBeenCalledWith('c/a.mp3');
  });

  it('shows the practice’s length on the track until the file says its own', () => {
    render(<RecordingPlayer practiceId="p1" audioPath="c/a.mp3" title="Nidra" minutes={20} />);
    expect(screen.getByRole('slider', { name: 'Where you are in the recording' })).toHaveAttribute(
      'aria-valuetext',
      '0:00 of 20:00',
    );
  });

  it('shows nothing when there is no recording to hear', async () => {
    loadRecording.mockResolvedValue({ kind: 'none' });
    const { container } = render(
      <RecordingPlayer practiceId="p1" audioPath="c/a.mp3" title="Nidra" autostart />,
    );
    await settle();
    expect(container).toBeEmptyDOMElement();
  });

  it('stops and lets go of the file when the sheet closes', async () => {
    loadRecording.mockResolvedValue({ kind: 'ready', url: 'blob:y' });
    const { unmount } = render(
      <RecordingPlayer practiceId="p1" audioPath="c/a.mp3" title="Nidra" autostart />,
    );
    await settle();
    unmount();
    expect(stopPlayer).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith('blob:y');
    expect(released).toHaveBeenCalledOnce();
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
    video_path: null,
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
