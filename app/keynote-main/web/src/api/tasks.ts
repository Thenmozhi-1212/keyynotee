import type { Task, TaskStatus, Priority } from '@keynote/shared/types';
import { get, post, patch } from './client';

interface RawTask {
  id: string;
  title: string;
  area: string | null;
  due_offset_days: number;
  status: string;
  priority: string | null;
  owner_person_id: string | null;
  owner_name: string | null;
  note: string | null;
}

const STATUS_MAP: Record<string, TaskStatus> = {
  todo: 'To do',
  in_progress: 'In progress',
  done: 'Done',
  blocked: 'Blocked',
};

const mapTask = (t: RawTask): Task => ({
  id: t.id,
  title: t.title,
  area: t.area ?? 'ven',
  divisionId: t.area ?? 'ven',
  daysBefore: t.due_offset_days,
  status: STATUS_MAP[t.status.toLowerCase()] ?? (t.status as TaskStatus),
  priority: (t.priority as Priority) ?? 'Medium',
  owner: t.owner_name ?? '',
  note: t.note ?? '',
} as unknown as Task);

// GET /tasks
export const listTasks = () => get<RawTask[]>('/tasks').then((rows) => rows.map(mapTask));

// POST /tasks
export interface NewTask { title: string; area: string; daysBefore: number; priority: Priority; note: string }
export const createTask = (input: NewTask) =>
  post<RawTask>('/tasks', {
    title: input.title,
    area: input.area,
    due_offset_days: input.daysBefore,
    priority: input.priority,
    note: input.note,
  }).then(mapTask);

// PATCH /tasks/{id}
export const setTaskStatus = (id: string, status: TaskStatus, reason?: string) =>
  patch<RawTask>(`/tasks/${id}`, { status: status.toLowerCase().replace(' ', '_'), note: reason }).then(mapTask);
