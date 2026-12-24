import { QueryClient } from '@tanstack/react-query';
import { ApiFailure } from '../api/client';

/** The one cache of server data. Exported so the offline queue can update guests while offline. */
export const queryClient = new QueryClient({
  defaultOptions: {
    // Live updates refresh what changed; this is only the safety net.
    // networkMode 'always': never hold a request back when the phone says it is offline. The API layer
    // decides what happens then (the kept copy for lists, the offline queue for desk actions).
    queries: { networkMode: 'always', staleTime: 60_000, refetchOnWindowFocus: true, retry: (n, e) => !(e instanceof ApiFailure && (e.status >= 400 || e.code === 'offline')) && n < 2 },
    mutations: { networkMode: 'always' },
  },
});
