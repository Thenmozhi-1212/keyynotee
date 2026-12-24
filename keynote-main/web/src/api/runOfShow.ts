import type { RunOfShowItem } from '@keynote/shared/types';
import { get, post } from './client';

interface RawRunOfShow {
  id: string;
  start_time: string;
  length_min: number;
  segment: string;
  note: string | null;
  owner_name: string | null;
}

const mapShow = (r: RawRunOfShow): RunOfShowItem => ({
  id: r.id,
  start: r.start_time,
  minutes: r.length_min,
  segment: r.segment,
  who: r.owner_name ?? '',
  note: r.note ?? '',
  kind: 'show',
});

// GET /run-of-show — ordered by start time
export const listRunOfShow = () => get<RawRunOfShow[]>('/run-of-show').then((rows) => rows.map(mapShow));

// "Running late": the segment overruns, and the server shifts every later start time by the same minutes.
export const runningLate = (id: string, minutes: number) => post(`/run-of-show/${id}/late`, { minutes }, { idempotent: true });
