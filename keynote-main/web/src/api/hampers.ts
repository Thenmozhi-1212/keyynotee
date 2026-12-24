import type { HamperKit, HamperComponent, KitKey } from '@keynote/shared/types';
import { get, patch } from './client';

// GET /hampers
export const listKits = () => get<HamperKit[]>('/hampers/kits');
export const listComponents = () => get<HamperComponent[]>('/hampers/components');

// PATCH /hampers/kits/{key}
export const updateKit = (key: KitKey, change: Partial<Pick<HamperKit, 'ordered' | 'received' | 'packed'>>) => patch<HamperKit>(`/hampers/kits/${key}`, change);

// PATCH /hampers/components/{id}
export const updateComponent = (id: string, received: number) => patch<HamperComponent>(`/hampers/components/${id}`, { received });
