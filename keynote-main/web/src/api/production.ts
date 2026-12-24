import type { ContentStatus, CardStatus, EquipState, ContentPiece, Camera, EquipmentItem, TechCheck, StageCheck } from '@keynote/shared/types';
import { get, patch } from './client';

// GET /production/...
export const listContent = () => get<ContentPiece[]>('/production/content');
export const listCameras = () => get<Camera[]>('/production/cameras');
export const listEquipment = () => get<EquipmentItem[]>('/production/equipment');
export const listTech = () => get<TechCheck[]>('/production/tech');
export const listStage = () => get<StageCheck[]>('/production/stage');

// PATCH /production/...
export const setContentStatus = (id: string, status: ContentStatus) => patch(`/production/content/${id}`, { status });
export const updateCamera = (id: string, change: { operator?: string; card?: CardStatus }) => patch(`/production/cameras/${id}`, change);
export const setEquipmentState = (id: string, state: EquipState) => patch(`/production/equipment/${id}`, { state });
export const setTechCheck = (id: string, passed: boolean) => patch(`/production/tech/${id}`, { passed });
export const setStageCheck = (key: string, done: boolean) => patch(`/production/stage/${key}`, { done });
