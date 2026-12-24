import type { RoleKey } from '@keynote/shared/types';
import { get, post, patch } from './client';

export interface Account {
  id: string;
  email: string;
  name: string;
  role: RoleKey;
  teamMemberId: string | null;
  teamMemberName: string | null;
  isActive: boolean;
  locked: boolean;
  invitePending: boolean;
  inviteExpired: boolean;
}
export interface Invite { invitePath: string; expiresAt: string }

// Founder only. There is no public sign-up: people are added here and set their password from a link.
export const listAccounts = () => get<Account[]>('/users');
export const createAccount = (a: { email: string; name: string; role: RoleKey; teamMemberId: string | null }) => post<Invite & { user: Account }>('/users', a);
export const updateAccount = (id: string, change: Partial<Pick<Account, 'name' | 'role' | 'teamMemberId' | 'isActive'>>) => patch<Account>(`/users/${id}`, change);
export const newInviteLink = (id: string) => post<Invite>(`/users/${id}/invite`);

// The invite link (no sign-in needed).
export const readInvite = (token: string) => get<{ name: string; email: string }>(`/auth/invite/${token}`);
export const acceptInvite = (token: string, password: string) => post<{ email: string }>(`/auth/invite/${token}`, { password });
