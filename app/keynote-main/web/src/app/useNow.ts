import { useEffect, useState } from 'react';
import { clockNow, type Now } from '@keynote/shared/dates';
import { useEvent } from '../api/queries';
import { useUi } from './store';

/** The current moment (real clock, or the rehearsal clock), refreshed every 30 seconds. */
export function useNow(): Now {
  const { data: ev } = useEvent();
  const sim = useUi((s) => s.sim);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);
  // Until the event has loaded, the rehearsal clock has no day to run on.
  return clockNow(ev?.date ?? '', ev ? sim : { on: false, min: 0 });
}
