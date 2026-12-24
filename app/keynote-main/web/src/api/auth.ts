import type { RoleKey, Session, SessionUser } from '@keynote/shared/types';
import { ApiFailure, get, post } from './client';

// GET /auth/me — returns 401 when signed out on the FastAPI backend.
export const getSession = async (): Promise<{ user: SessionUser | null; training: boolean }> => {
  try {
    const data = await get<{ authenticated?: boolean; device_label?: string; user?: SessionUser | null; training?: boolean }>('/auth/me');
    if (data.user !== undefined) return { user: data.user, training: Boolean(data.training) };
    return {
      user: data.authenticated
        ? { id: 'shared', name: data.device_label || 'Staff Desk', email: 'desk@keynote.local', role: 'founder' as RoleKey }
        : null,
      training: false,
    };
  } catch (e) {
    if (e instanceof ApiFailure && e.status === 401) {
      return { user: null, training: false };
    }
    throw e;
  }
};

export const signIn = async (email: string, password: string): Promise<Session> => {
  await post('/auth/login', { password, device_label: email || 'Web Desk' });
  return {
    user: { id: 'shared', name: email || 'Staff Desk', email: email || 'desk@keynote.local', role: 'founder' as RoleKey },
    training: false,
  };
};

export const signOut = () => post('/auth/logout');

// Single shared login mode has no per-role demo accounts.
export const getDemoAccounts = async () => ({
  accounts: [] as { email: string; role: RoleKey; name: string }[],
  password: 'keynote-demo-2026',
});
