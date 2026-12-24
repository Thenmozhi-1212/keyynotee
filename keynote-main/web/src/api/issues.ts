import type { Issue, IssueStatus, Severity } from '@keynote/shared/types';
import { get, post, patch } from './client';

// GET /issues
export const listIssues = () => get<Issue[]>('/issues');

// POST /issues — anyone can log an issue in about ten seconds.
export interface NewIssue { text: string; area: string; severity: Severity; owner: string }
export const createIssue = (input: NewIssue) => post<Issue>('/issues', input, { idempotent: true });

// PATCH /issues/{id} — the producer closes issues.
export const setIssueStatus = (id: string, status: IssueStatus) => patch<Issue>(`/issues/${id}`, { status });
