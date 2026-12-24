import type { Vendor, VendorStatus, BudgetLine } from '@keynote/shared/types';
import { get, post, patch } from './client';

// GET /vendors — founder and producer only (quotes are budget).
export const listVendors = () => get<Vendor[]>('/vendors');

// POST /vendors, PATCH /vendors/{id}
export type VendorInput = Pick<Vendor, 'category' | 'name' | 'contact' | 'quote' | 'daysBefore' | 'notes'>;
export const saveVendor = (id: string | null, input: VendorInput) => (id ? patch<Vendor>(`/vendors/${id}`, input) : post<Vendor>('/vendors', input));

export const setVendorStatus = (id: string, status: VendorStatus) => patch<Vendor>(`/vendors/${id}`, { status });

// GET /budget
export const listBudget = () => get<BudgetLine[]>('/budget');

// PATCH /budget/{id} — founder only; paid cannot be negative.
export const updateBudgetLine = (id: string, change: Partial<Pick<BudgetLine, 'planned' | 'paid'>>) => patch<BudgetLine>(`/budget/${id}`, change);
