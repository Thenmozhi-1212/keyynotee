// Small shared state: who is signed in, theme, training mode, the rehearsal clock, the live-update
// connection, the drawer and the toast. Server data never lives here; it comes through TanStack Query.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { RoleKey, Session, SessionUser } from '@keynote/shared/types';

export type LiveState = 'connecting' | 'online' | 'reconnecting';
/** online, offline (actions are saved on this phone), or syncing (sending saved actions). */
export type NetState = 'online' | 'offline' | 'syncing';
export interface SyncProblem { operationId: string; label: string; message: string; at: number }

interface UiState {
  /** null until the server has said who is signed in. The role comes from the login, never from the screen. */
  user: SessionUser | null;
  role: RoleKey;
  /** Set by the server (TRAINING_MODE): shows the sample-data tools and rehearsal. Off for the real event. */
  training: boolean;
  theme: 'light' | 'dark' | null; // null = follow the phone
  sim: { on: boolean; min: number };
  live: LiveState;
  net: NetState;
  /** Desk actions saved on this phone, waiting to be sent. */
  pending: number;
  /** Saved actions the server refused: shown until someone dismisses them, never dropped silently. */
  problems: SyncProblem[];
  drawer: boolean;
  toast: { id: number; text: string } | null;
  setSession: (s: Session | null) => void;
  setTheme: (t: 'light' | 'dark') => void;
  setSim: (s: Partial<{ on: boolean; min: number }>) => void;
  setLive: (l: LiveState) => void;
  setNet: (n: NetState) => void;
  setQueue: (pending: number, problems: SyncProblem[]) => void;
  setDrawer: (open: boolean) => void;
  showToast: (text: string) => void;
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      user: null,
      role: 'volunteer',
      training: false,
      theme: null,
      sim: { on: false, min: 16 * 60 + 35 },
      live: 'connecting',
      net: 'online',
      pending: 0,
      problems: [],
      drawer: false,
      toast: null,
      // Signing out, or leaving training mode, ends any rehearsal.
      setSession: (s) =>
        set((st) => ({ user: s?.user ?? null, role: s?.user.role ?? 'volunteer', training: !!s?.training, sim: s?.training ? st.sim : { ...st.sim, on: false } })),
      setTheme: (theme) => set({ theme }),
      setSim: (p) => set((s) => ({ sim: { ...s.sim, ...p } })),
      setLive: (live) => set({ live }),
      setNet: (net) => set({ net }),
      setQueue: (pending, problems) => set({ pending, problems }),
      setDrawer: (drawer) => set({ drawer }),
      showToast: (text) => set({ toast: { id: Date.now(), text } }),
    }),
    {
      name: 'keynote_ui_v2',
      partialize: (s) => ({ theme: s.theme, sim: s.sim }),
    },
  ),
);

export const toast = (text: string) => useUi.getState().showToast(text);
