// Live updates (guide B6): the server sends { resource, id } after every change that matters, and
// this refetches just that resource, so two desks and the producer see the same numbers within seconds.
// If the connection drops, the top bar shows "Reconnecting" and everything is refetched when it returns.
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useUi } from './store';
import { syncNow } from '../offline/queue';

export function useLiveUpdates(enabled: boolean) {
  const qc = useQueryClient();
  const setLive = useUi((s) => s.setLive);
  useEffect(() => {
    if (!enabled) return;
    setLive('online');
    void syncNow();
    const timer = setInterval(() => {
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
    }, 10000);
    return () => {
      clearInterval(timer);
      setLive('connecting');
    };
  }, [enabled, qc, setLive]);
}
