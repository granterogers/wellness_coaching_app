import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './i18n';
import './styles/app.css';
import { router } from '@/app/routes';
import { registerServiceWorker } from '@/app/sw-register';
import { activateMembership, hasLocalSession } from '@/adapters/auth';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
});

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);

registerServiceWorker();

// A client whose activation hasn't gone through yet (offline, a slow network, an invite re-sent
// after a withdrawal) is activated on a later start, when back online, or back in the foreground.
// Once their link is accepted these are no-ops that make no request.
function retryActivation() {
  if (hasLocalSession()) void activateMembership();
}
retryActivation();
addEventListener('online', retryActivation);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') retryActivation();
});
