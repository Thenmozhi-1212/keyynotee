import type { TeamMember } from '@keynote/shared/types';
import { get, post } from './client';

interface RawPerson {
  id: string;
  name: string;
  division_id: string | null;
  kind: TeamMember['kind'];
  role: string | null;
  phone: string | null;
  call_time: string | null;
  is_lead: boolean;
  is_deputy: boolean;
  arrived_at: string | null;
  meal_at: string | null;
}

const mapPerson = (p: RawPerson): TeamMember => ({
  id: p.id,
  name: p.name,
  divisionId: p.division_id ?? '',
  kind: p.kind,
  role: p.role ?? '',
  phone: p.phone ?? '',
  callTime: p.call_time ?? undefined,
  isLead: p.is_lead,
  isDeputy: p.is_deputy,
  arrivedAt: p.arrived_at ?? undefined,
  mealAt: p.meal_at ?? undefined,
} as TeamMember);

// GET /people
export const listTeam = () => get<RawPerson[]>('/people').then((rows) => rows.map(mapPerson));

// POST /people
export interface NewMember { name: string; divisionId: string; kind: TeamMember['kind']; role: string; phone: string }
export const createMember = (input: NewMember) =>
  post<RawPerson>('/people', {
    name: input.name,
    division_id: input.divisionId || null,
    kind: input.kind,
    role: input.role,
    phone: input.phone,
  }).then(mapPerson);

// POST /people/{id}/arrived (and undo)
export const toggleArrived = (id: string) => post<RawPerson>(`/people/${id}/arrived`, {}, { idempotent: true }).then(mapPerson);

// Crew meal served (and undo)
export const toggleMeal = (id: string) => post<RawPerson>(`/people/${id}/meal`, {}, { idempotent: true }).then(mapPerson);
