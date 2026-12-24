// Role groups used as the policy on each endpoint (guide B5). One role per user.
import type { Role } from '../db/schema';

export const ALL: Role[] = ['founder', 'producer', 'desk', 'volunteer', 'vendor'];
export const FOUNDER: Role[] = ['founder'];
export const PLANNERS: Role[] = ['founder', 'producer'];
export const DESK: Role[] = ['founder', 'producer', 'desk'];
/** May see guest records. Vendors never see the guest list. */
export const GUEST_READERS: Role[] = ['founder', 'producer', 'desk', 'volunteer'];
export const PRODUCTION: Role[] = ['founder', 'producer', 'vendor'];
