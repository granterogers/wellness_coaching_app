import { StrictMode, useEffect, type ReactNode } from 'react';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { persistOptions, queryClient } from '@/app/queryClient';
import { UpdatePrompt } from '@/app/UpdatePrompt';

/**
 * Everything round the router, the same in the browser and in the build's drawing of /join
 * (./prerender.tsx): the browser adopts that drawing in place (hydration), which needs the same tree
 * on both sides, element for element. `onReady` runs once the first render is in the page (in the
 * browser only: effects never run in the build).
 */
export function AppTree({ children, onReady }: { children: ReactNode; onReady?: () => void }) {
  useEffect(() => {
    onReady?.();
  }, [onReady]);
  return (
    <StrictMode>
      <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
        {children}
        <UpdatePrompt />
      </PersistQueryClientProvider>
    </StrictMode>
  );
}
