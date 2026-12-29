import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const loadPhoto = vi.fn<(path: string) => Promise<string | null>>();
const listeners = new Set<(path: string) => void>();
vi.mock('@/adapters/photos', () => ({
  loadPhoto: (path: string) => loadPhoto(path),
  onPhotoDropped: (listener: (path: string) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
}));

const { Avatar, photoKey } = await import('./Avatar');

const PATH = '11111111-1111-4111-8111-000000000102/a1b2c3d4-0001-4000-8000-000000000001.jpg';

function wrap(
  children: ReactNode,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const avatar = (container: HTMLElement) => container.querySelector('.avatar') as HTMLElement;

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('Avatar', () => {
  it('shows the initial, drawn by CSS, when there is no photo, hidden from assistive technology', () => {
    const { container } = render(wrap(<Avatar name="ana López" photoPath={null} size="me" />));
    const el = avatar(container);
    expect(el.dataset.initial).toBe('A');
    expect(el.textContent).toBe('');
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.className).toBe('avatar avatar-me');
    expect(loadPhoto).not.toHaveBeenCalled();
  });

  it('holds an empty disc while the photo comes, then shows it', async () => {
    let arrive: (url: string) => void = () => undefined;
    loadPhoto.mockReturnValue(
      new Promise((resolve) => {
        arrive = resolve;
      }),
    );
    const { container } = render(wrap(<Avatar name="Ana" photoPath={PATH} size="detail" />));
    const el = avatar(container);
    // Never the initial first, then the photo.
    expect(el.dataset.initial).toBeUndefined();
    expect(el.querySelector('img')).toBeNull();
    act(() => {
      arrive('blob:ana');
    });
    const img = await vi.waitFor(() => {
      const found = el.querySelector('img');
      expect(found?.getAttribute('src')).toBe('blob:ana');
      return found;
    });
    expect(img?.getAttribute('alt')).toBe('');
    expect(el.dataset.photo).toBe('');
    expect(loadPhoto).toHaveBeenCalledWith(PATH);
  });

  it('shows the initial when the photo can’t be seen, or fails to draw', async () => {
    loadPhoto.mockResolvedValue(null);
    const none = render(wrap(<Avatar name="Ana" photoPath={PATH} size="roster" />));
    await vi.waitFor(() => {
      expect(avatar(none.container).dataset.initial).toBe('A');
    });
    loadPhoto.mockResolvedValue('blob:revoked');
    const broken = render(wrap(<Avatar name="Nuno" photoPath={PATH} size="roster" />));
    const img = await vi.waitFor(() => {
      const found = avatar(broken.container).querySelector('img');
      expect(found).not.toBeNull();
      return found as HTMLImageElement;
    });
    fireEvent.error(img);
    expect(avatar(broken.container).querySelector('img')).toBeNull();
    expect(avatar(broken.container).dataset.initial).toBe('N');
  });

  it('shows a photo just made at once (its URL already in the cache), without fetching it', () => {
    const client = new QueryClient();
    client.setQueryData(photoKey(PATH), 'blob:new');
    const { container } = render(wrap(<Avatar name="Ana" photoPath={PATH} size="me" />, client));
    expect(avatar(container).querySelector('img')?.getAttribute('src')).toBe('blob:new');
    expect(loadPhoto).not.toHaveBeenCalled();
  });

  it('forgets a URL the adapter lets go of, so nothing holds a dead one', async () => {
    const client = new QueryClient();
    client.setQueryData(photoKey(PATH), 'blob:old');
    render(wrap(<Avatar name="Ana" photoPath={null} size="me" />, client));
    await vi.waitFor(() => {
      expect(listeners.size).toBe(1);
    });
    for (const listener of listeners) listener(PATH);
    expect(client.getQueryData(photoKey(PATH))).toBeUndefined();
  });

  it('in a long list, fetches only once near the screen', async () => {
    let seen: (entries: { isIntersecting: boolean }[]) => void = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: typeof seen) {
          seen = cb;
        }
        observe() {
          return undefined;
        }
        disconnect = disconnect;
      },
    );
    loadPhoto.mockResolvedValue('blob:ana');
    const { container } = render(wrap(<Avatar name="Ana" photoPath={PATH} size="roster" lazy />));
    expect(loadPhoto).not.toHaveBeenCalled();
    expect(avatar(container).dataset.initial).toBeUndefined();
    act(() => {
      seen([{ isIntersecting: false }]);
    });
    expect(loadPhoto).not.toHaveBeenCalled();
    act(() => {
      seen([{ isIntersecting: true }]);
    });
    await vi.waitFor(() => {
      expect(avatar(container).querySelector('img')?.getAttribute('src')).toBe('blob:ana');
    });
    expect(disconnect).toHaveBeenCalled();
  });
});
