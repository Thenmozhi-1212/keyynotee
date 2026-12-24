import type { Message, MessageStatus, MessageTemplate } from '@keynote/shared/types';
import { get, post, patch } from './client';

// GET /messages — the schedule and its four templates.
export const listMessages = () => get<Message[]>('/messages');
export const listTemplates = () => get<MessageTemplate[]>('/messages/templates');

export const setMessageStatus = (id: string, status: MessageStatus) => patch(`/messages/${id}`, { status });

// POST /messages/{id}/send — the server queues one copy per guest and a background job sends them.
export const sendMessage = (id: string, again = false) => post<{ queued: number }>(`/messages/${id}/send`, { again });
