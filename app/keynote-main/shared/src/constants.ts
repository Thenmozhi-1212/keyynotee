// Fixed lists from the Launch Event Plan. If the plan changes, change these first.
// (Later these come from the event settings on the server.)
import type { GroupKey, GroupInfo, ZoneKey } from './types';

export const GROUPS: Record<GroupKey, GroupInfo> = {
  inf: { label: 'Influencers', short: 'Influencer', target: 50, zone: 'Centre block, front' },
  int: { label: 'Interns and juniors', short: 'Intern', target: 20, zone: 'Behind the influencers' },
  biz: { label: 'Business people and models', short: 'Business', target: 20, zone: 'Aisle seats, models in centre' },
  fam: { label: 'Friends and family', short: 'Friends', target: 10, zone: 'Side blocks' },
};
export const GROUP_KEYS = Object.keys(GROUPS) as GroupKey[];

export const CONFIRMED_TARGET = 100;

export const ZONE_LABEL: Record<ZoneKey, string> = {
  inf: 'Influencers and models',
  int: 'Interns and juniors',
  biz: 'Business people',
  fam: 'Friends and family',
  crew: 'Crew, cameras and control desk',
  buf: 'Buffer',
};

export const AREAS: Record<string, string> = {
  ven: 'Venue', vnd: 'Vendors', inv: 'Invitations', con: 'Video and screen content', app: 'App and backend',
  brd: 'Branding and dressing', hos: 'Hospitality and hampers', leg: 'Legal and consent', saf: 'Safety and logistics',
  ppl: 'People and rehearsal', post: 'After the event',
};
/** Which division owns each task area (the division lead becomes the default owner). */
export const AREA_DIVISION: Record<string, string> = {
  ven: 'lead', vnd: 'lead', inv: 'reg', con: 'stage', app: 'tech', brd: 'hosp', hos: 'hosp', leg: 'lead', saf: 'care', ppl: 'lead', post: 'lead',
};

export const TASK_STATUSES = ['To do', 'In progress', 'Blocked', 'Done'] as const;
export const CONTENT_STATUSES = ['To do', 'In progress', 'Ready', 'Tested'] as const;
export const CARD_STATUSES = ['Not formatted', 'Formatted', 'Recording', 'Backed up'] as const;
export const EQUIP_STATES = ['Not packed', 'Packed', 'Loaded', 'On site', 'Returned'] as const;
export const MESSAGE_STATUSES = ['Not sent', 'Draft', 'Sent'] as const;
export const ISSUE_STATUSES = ['Open', 'In progress', 'Resolved'] as const;
export const ISSUE_AREAS = ['Registration', 'Seating', 'Hospitality', 'Hampers', 'Parking', 'Cameras', 'Sound', 'Screen', 'Tech', 'Safety', 'Other'];
export const REPLIES = ['confirmed', 'pending', 'waitlist', 'declined'] as const;

export const TWO_WHEELER_CAPACITY = 80;
export const GUESTS_PER_PAGE = 25;
export const PASSES_PER_PAGE = 12;

/** Planning assumptions for how many invitees turn up (replace after the first RSVP count). */
export const TURN_UP_RATE: Record<GroupKey, number> = { inf: 0.75, biz: 0.7, int: 0.9, fam: 0.9 };

/** Keynote 1: ten segments that add up to 22 minutes, plus 3 minutes of buffer. */
export const KEYNOTE_BUDGET: [string, number][] = [['Opening hook', 1], ['Smart Menu', 2.5], ['Spotlight', 2.5], ['Explore: price and availability', 2.5], ['Experiences', 2.5], ['Explore restaurants by vibe', 2], ['Plan My Table (flagship)', 3.5], ['Passport perks comparison', 2.5], ['Travel Mode: the next flagship feature', 1.5], ['Download call-to-action', 1.5]];

export const HAMPER_RULES = [
  'Give the same hamper to everyone in a group, whatever they write.',
  'Hand them out at the end, from 7:08 PM, not at the start.',
  'Business guests receive theirs as they leave at 5:45 PM, escorted by a host.',
  'No cash and no alcohol.',
  'Remind guests to say they received a gift when they post. Wording to be confirmed by the lawyer.',
];
