// Who may open which page. The frontend hides what a role should not see, but that is only a
// courtesy: the server must refuse the same requests (guide B5).
import type { RoleKey } from './types';

export type PageKey =
  | 'overview' | 'show' | 'tasks' | 'guests' | 'invites' | 'seating' | 'people' | 'budget'
  | 'checkin' | 'food' | 'hampers' | 'parking' | 'production' | 'issues' | 'after' | 'setup';

export const ROLES: Record<RoleKey, { label: string; pages: 'all' | 'all-but-setup' | PageKey[] }> = {
  founder: { label: 'Founder', pages: 'all' },
  producer: { label: 'Event producer', pages: 'all-but-setup' },
  desk: { label: 'Check-in desk', pages: ['overview', 'show', 'checkin', 'guests', 'seating', 'food', 'hampers', 'issues'] },
  volunteer: { label: 'Volunteer', pages: ['overview', 'show', 'people', 'issues'] },
  vendor: { label: 'Vendor', pages: ['show', 'production', 'people', 'issues'] },
};

export function canOpen(role: RoleKey, page: PageKey): boolean {
  const p = ROLES[role].pages;
  if (p === 'all') return true;
  if (p === 'all-but-setup') return page !== 'setup';
  return p.includes(page);
}

/** Founder, producer and desk see full phone numbers; volunteers and vendors see them masked. */
export const seesFullPhones = (role: RoleKey) => role === 'founder' || role === 'producer' || role === 'desk';

export const ROLE_KEYS = Object.keys(ROLES) as RoleKey[];
