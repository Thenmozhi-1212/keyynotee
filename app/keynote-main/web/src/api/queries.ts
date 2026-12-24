// TanStack Query hooks: one query per resource, and one helper for every action.
// After an action, only the resources it touched are refreshed, quietly.
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { getEvent, listDivisions } from './event';
import { listGuests } from './guests';
import { listTasks } from './tasks';
import { listTeam } from './team';
import { listVendors, listBudget } from './vendors';
import { listKits, listComponents } from './hampers';
import { listParking, listParkingZones } from './parking';
import { listContent, listCameras, listEquipment, listTech, listStage } from './production';
import { listIssues } from './issues';
import { listMessages, listTemplates } from './messages';
import { listRunOfShow } from './runOfShow';
import { listAccounts } from './users';
import { errorMessage, ApiFailure } from './client';
import { toast } from '../app/store';

const RESOURCES = {
  event: getEvent, divisions: listDivisions, guests: listGuests, tasks: listTasks, team: listTeam, vendors: listVendors,
  budget: listBudget, hampers: listKits, components: listComponents, parking: listParking, parkingZones: listParkingZones,
  content: listContent, cameras: listCameras, equipment: listEquipment, tech: listTech, stage: listStage,
  issues: listIssues, messages: listMessages, templates: listTemplates, runOfShow: listRunOfShow, accounts: listAccounts,
} as const;
export type Resource = keyof typeof RESOURCES;
type DataOf<K extends Resource> = Awaited<ReturnType<(typeof RESOURCES)[K]>>;

/** One server list. Pass enabled=false when this role may not read it, so no request is sent. */
export function useResource<K extends Resource>(key: K, enabled = true) {
  return useQuery<DataOf<K>>({ queryKey: [key], queryFn: RESOURCES[key] as () => Promise<DataOf<K>>, enabled });
}

export const useEvent = () => useResource('event');
export const useGuests = () => useResource('guests');
export const useTasks = () => useResource('tasks');
export const useTeam = () => useResource('team');
export const useDivisions = () => useResource('divisions');
export const useIssues = () => useResource('issues');
export const useRunOfShow = () => useResource('runOfShow');

interface ActionOptions<V, R> {
  /** Resources to refresh afterwards. */
  touches: Resource[];
  /** Change the cached list straight away so selects and checkboxes do not jump back. */
  optimistic?: (qc: QueryClient, vars: V) => void;
  /** Toast shown when it worked. */
  done?: string | ((result: R, vars: V) => string | null);
  /** Error codes the screen handles itself (no toast). */
  handles?: string[];
}

/** An action that calls the server. While it runs, `isPending` disables the button (no double taps). */
export function useAction<V = void, R = unknown>(fn: (vars: V) => Promise<R>, opts: ActionOptions<V, R>) {
  const qc = useQueryClient();
  return useMutation<R, unknown, V>({
    mutationFn: fn,
    onMutate: async (vars) => {
      if (opts.optimistic) {
        await Promise.all(opts.touches.map((k) => qc.cancelQueries({ queryKey: [k] })));
        opts.optimistic(qc, vars);
      }
    },
    onSuccess: (r, vars) => {
      const msg = typeof opts.done === 'function' ? opts.done(r, vars) : opts.done;
      if (msg) toast(msg);
    },
    onError: (e) => {
      if (e instanceof ApiFailure && opts.handles?.includes(e.code)) return;
      toast(errorMessage(e));
    },
    onSettled: () => Promise.all(opts.touches.map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
}

/** Patch one item in a cached list by id (for optimistic updates). */
export function patchCached<T extends { id?: string; key?: string }>(qc: QueryClient, key: Resource, match: (x: T) => boolean, patch: Partial<T>) {
  qc.setQueryData<T[]>([key], (old) => old?.map((x) => (match(x) ? { ...x, ...patch } : x)));
}
