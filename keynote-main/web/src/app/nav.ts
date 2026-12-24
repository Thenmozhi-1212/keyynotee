import type { IconName } from '../components/Icon';
import type { PageKey } from '@keynote/shared/permissions';
import { canOpen } from '@keynote/shared/permissions';
import type { RoleKey } from '@keynote/shared/types';

export interface NavItem { key: PageKey; path: string; label: string; icon: IconName }

/** Sidebar groups, by phase of the event. One address per page. */
export const NAV: [string, NavItem[]][] = [
  ['Command', [
    { key: 'overview', path: '/overview', label: 'Overview', icon: 'home' },
    { key: 'show', path: '/run-of-show', label: 'Run of show', icon: 'clock' },
  ]],
  ['Plan', [
    { key: 'tasks', path: '/tasks', label: 'Tasks', icon: 'tasks' },
    { key: 'guests', path: '/guests', label: 'Guests and passes', icon: 'users' },
    { key: 'invites', path: '/invitations', label: 'Invitations', icon: 'mail' },
    { key: 'seating', path: '/seating', label: 'Seating', icon: 'seat' },
    { key: 'people', path: '/people', label: 'People and vendors', icon: 'team' },
    { key: 'budget', path: '/budget', label: 'Budget', icon: 'wallet' },
  ]],
  ['Event day', [
    { key: 'checkin', path: '/check-in', label: 'Check-in desk', icon: 'scan' },
    { key: 'food', path: '/hospitality', label: 'Hospitality', icon: 'food' },
    { key: 'hampers', path: '/hampers', label: 'Hampers', icon: 'gift' },
    { key: 'parking', path: '/parking', label: 'Parking', icon: 'car' },
    { key: 'production', path: '/production', label: 'Production', icon: 'video' },
    { key: 'issues', path: '/issues', label: 'Issues', icon: 'alert' },
  ]],
  ['After', [
    { key: 'after', path: '/after', label: 'After the event', icon: 'flag' },
    { key: 'setup', path: '/setup', label: 'Setup', icon: 'cog' },
  ]],
];

export const ALL_PAGES = NAV.flatMap(([, items]) => items);
export const pathOf = (key: PageKey) => ALL_PAGES.find((p) => p.key === key)!.path;
export const pageAt = (path: string) => ALL_PAGES.find((p) => p.path === path);
export const firstAllowedPath = (role: RoleKey) => (ALL_PAGES.find((p) => canOpen(role, p.key)) ?? ALL_PAGES[0]).path;
