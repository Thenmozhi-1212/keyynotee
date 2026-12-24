import type { EventInfo, Division } from '@keynote/shared/types';
import { get, call } from './client';

interface RawEventSettings {
  name: string;
  date: string;
  venue: string;
  hall_capacity: number | null;
}

const mapEvent = (r: RawEventSettings): EventInfo => ({
  name: r.name,
  date: r.date,
  venue: r.venue,
  hallSeats: r.hall_capacity ?? 120,
  timeZone: 'Asia/Kolkata',
});

// GET /event-settings
export const getEvent = () => get<RawEventSettings>('/event-settings').then(mapEvent);

// PUT /event-settings
export const updateEvent = (change: Partial<Pick<EventInfo, 'name' | 'venue' | 'date'>> & { password?: string }) =>
  call<RawEventSettings>('PUT' as 'PATCH', '/event-settings', change).then(mapEvent);

// GET /divisions
export const listDivisions = () => get<Division[]>('/divisions');
