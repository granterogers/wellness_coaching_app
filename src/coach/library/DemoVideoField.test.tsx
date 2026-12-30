import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../i18n';
import i18n from 'i18next';
import type { EncodeOptions, Encoded, EncodeProblem } from './encodeVideo';

type Answer = Encoded | { problem: EncodeProblem };
const encodeDemoVideo = vi.fn<(file: Blob, opts: EncodeOptions) => Promise<Answer>>();
vi.mock('./encodeVideo', () => ({
  encodeDemoVideo: (file: Blob, opts: EncodeOptions) => encodeDemoVideo(file, opts),
}));
vi.mock('./data', () => ({
  useVideoSpace: () => ({
    data: { used: 100_000_000, cap: 524_288_000, allUsed: 300_000_000, allCap: 891_289_600 },
  }),
  roomOf: () => 400_000_000,
  videoUrl: () => Promise.resolve('https://storage.test/v.mp4'),
  videoFacts: () => Promise.resolve(4_000_000),
}));

const { DemoVideoField } = await import('./DemoVideoField');

const onChoose = vi.fn();
const onRemove = vi.fn();
const onKeep = vi.fn();
const onEncoding = vi.fn();

beforeEach(async () => {
  vi.clearAllMocks();
  encodeDemoVideo.mockReset();
  URL.createObjectURL = () => 'blob:clip';
  URL.revokeObjectURL = () => undefined;
  await i18n.changeLanguage('en');
});

function field(
  props: { stored?: string | null; video?: { blob: Blob; path: string; seconds: number } | null } = {},
) {
  return render(
    <DemoVideoField
      stored={props.stored ?? null}
      video={props.video ?? null}
      coachId="c1"
      onChoose={onChoose}
      onRemove={onRemove}
      onKeep={onKeep}
      onEncoding={onEncoding}
    />,
  );
}
const choose = (root: HTMLElement) => {
  const input = root.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('no file input');
  fireEvent.change(input, { target: { files: [new File(['x'], 'clip.mov', { type: 'video/quicktime' })] } });
};
const status = () => screen.getAllByRole('status').find((e) => e.classList.contains('library-recording-now'));

describe('DemoVideoField', () => {
  it('says so when this browser can’t encode, naming what to try', async () => {
    encodeDemoVideo.mockResolvedValue({ problem: 'unsupported' });
    const { container } = field();
    choose(container);
    expect(
      await screen.findByText(
        'This browser can’t make the video smaller. Try Chrome or Edge on a computer, or Safari.',
      ),
    ).toBeInTheDocument();
    expect(onChoose).not.toHaveBeenCalled();
    expect(onEncoding.mock.calls).toEqual([[true], [false]]);
  });

  it('names an HEVC clip and the way round it', async () => {
    encodeDemoVideo.mockResolvedValue({ problem: 'hevc' });
    const { container } = field();
    choose(container);
    expect(await screen.findByRole('alert')).toHaveTextContent(/HEVC .* Most Compatible/);
  });

  it('announces encoding at its start, each quarter and its end, and Stop lets it go', async () => {
    let opts: EncodeOptions | undefined;
    encodeDemoVideo.mockImplementation((_f, o) => {
      opts = o;
      return new Promise<Answer>((resolve) => {
        o.signal.addEventListener('abort', () => {
          resolve({ problem: 'cancelled' });
        });
      });
    });
    const { container } = field();
    choose(container);
    await screen.findByRole('button', { name: 'Stop' });
    expect(status()).toHaveTextContent('Reading the clip…');
    act(() => opts?.onProgress(0.1));
    expect(status()).toHaveTextContent('Making the video smaller for phones: 0%');
    act(() => opts?.onProgress(0.24));
    expect(status()).toHaveTextContent(': 0%');
    act(() => opts?.onProgress(0.26));
    expect(status()).toHaveTextContent(': 25%');
    expect(screen.getByRole('progressbar', { name: 'Progress' })).toHaveAttribute('value', '0.26');
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(opts?.signal.aborted).toBe(true);
    expect(onEncoding).toHaveBeenLastCalledWith(false);
    await act(async () => {
      await Promise.resolve();
    });
    expect(onChoose).not.toHaveBeenCalled();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
  });

  it('while replacing, offers Keep the current video first, which keeps it', () => {
    field({ stored: 'c1/old.mp4', video: { blob: new Blob(['x']), path: 'c1/new.mp4', seconds: 42 } });
    const buttons = screen.getAllByRole('button').map((b) => b.textContent);
    expect(buttons[0]).toBe('Keep the current video');
    expect(status()).toHaveTextContent('0:42');
    fireEvent.click(screen.getByRole('button', { name: 'Keep the current video' }));
    expect(onKeep).toHaveBeenCalledOnce();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('keeps numbers and units together', () => {
    field();
    // (Testing Library's matchers fold a no-break space into a space, so the text is read as it is.)
    const hint = [...document.querySelectorAll('.field-hint')].map((e) => e.textContent).join(' ');
    expect(hint).toContain('95\u00a0MB of 500\u00a0MB');
  });

  it('watches the stored video only when asked, then shows its size', async () => {
    field({ stored: 'c1/old.mp4' });
    expect(screen.queryByLabelText('Demo video', { selector: 'video' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    expect(await screen.findByLabelText('Demo video', { selector: 'video' })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(status()?.textContent).toBe('A demo video is attached: 3.8\u00a0MB.');
    });
  });
});
