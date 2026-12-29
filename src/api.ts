import type {
  BatchMode,
  BatchSummary,
  ConcurrencyMode,
  PresetDefinition,
  SheetLayoutSettings,
  VectorizationSettings,
} from '../shared/types.js';

export interface AppMeta {
  appName: string;
  version: string;
  ghostscriptVersion: string | null;
  baseOutputDir: string;
  presets: PresetDefinition[];
  recovery: { recovered: boolean; interruptedCount: number };
}

async function jsonReq<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  getMeta: () => jsonReq<AppMeta>('/api/meta'),
  getBatch: () => jsonReq<BatchSummary>('/api/batch'),
  newBatch: (mode?: BatchMode) =>
    jsonReq<BatchSummary>('/api/batch/new', { method: 'POST', body: JSON.stringify({ mode }) }),
  setMode: (mode: BatchMode) =>
    jsonReq<BatchSummary>('/api/batch/mode', { method: 'POST', body: JSON.stringify({ mode }) }),
  setConcurrency: (concurrency: ConcurrencyMode) =>
    jsonReq<BatchSummary>('/api/batch/concurrency', { method: 'POST', body: JSON.stringify({ concurrency }) }),
  updateGlobalSettings: (settings: Partial<VectorizationSettings>, resetOverrides = false) =>
    jsonReq<BatchSummary>('/api/batch/settings', {
      method: 'POST',
      body: JSON.stringify({ settings, resetOverrides }),
    }),
  updateSheetSettings: (settings: Partial<SheetLayoutSettings>) =>
    jsonReq<BatchSummary>('/api/batch/sheet-settings', {
      method: 'POST',
      body: JSON.stringify({ settings }),
    }),
  uploadFiles: async (files: FileList | File[]) => {
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append('files', f));
    const res = await fetch('/api/batch/upload', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || 'Upload failed');
    return data as { addedCount: number; summary: BatchSummary };
  },
  importFolder: (folderPath: string, recursive: boolean) =>
    jsonReq<{ addedCount: number; summary: BatchSummary }>('/api/batch/import-folder', {
      method: 'POST',
      body: JSON.stringify({ folderPath, recursive }),
    }),
  importSamples: () =>
    jsonReq<{ addedCount: number; summary: BatchSummary }>('/api/batch/import-samples', { method: 'POST' }),
  startBatch: (retryFailedOnly = false) =>
    jsonReq<{ started: boolean; batchId: string }>('/api/batch/start', {
      method: 'POST',
      body: JSON.stringify({ retryFailedOnly }),
    }),
  pause: () => jsonReq<BatchSummary>('/api/batch/pause', { method: 'POST' }),
  resume: () => jsonReq<BatchSummary>('/api/batch/resume', { method: 'POST' }),
  cancelPending: () => jsonReq<BatchSummary>('/api/batch/cancel-pending', { method: 'POST' }),
  cancelJobs: (jobIds: string[]) =>
    jsonReq<BatchSummary>('/api/batch/cancel-jobs', { method: 'POST', body: JSON.stringify({ jobIds }) }),
  skipJobs: (jobIds: string[]) =>
    jsonReq<BatchSummary>('/api/batch/skip-jobs', { method: 'POST', body: JSON.stringify({ jobIds }) }),
  clearCompleted: () => jsonReq<BatchSummary>('/api/batch/clear-completed', { method: 'POST' }),
  removeJob: (jobId: string) => jsonReq<BatchSummary>(`/api/jobs/${jobId}`, { method: 'DELETE' }),
  updateJobOverride: (jobId: string, override: Partial<VectorizationSettings> | undefined) =>
    jsonReq<BatchSummary>(`/api/jobs/${jobId}/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ override }),
    }),
  resolveDuplicate: (groupId: string, action: 'keep-both' | 'skip-duplicate' | 'remove-duplicate') =>
    jsonReq<BatchSummary>(`/api/duplicates/${groupId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  generateSheet: () => jsonReq<BatchSummary>('/api/batch/generate-sheet', { method: 'POST' }),
  createZip: () =>
    jsonReq<{ zipPath: string; downloadUrl: string }>('/api/batch/zip', { method: 'POST' }),
  createFormatZip: (format: 'svg' | 'eps', jobIds?: string[]) =>
    jsonReq<{ zipPath: string; fileCount: number; downloadUrl: string }>('/api/batch/export-zip', {
      method: 'POST',
      body: JSON.stringify({ format, jobIds }),
    }),
  openFolder: () => jsonReq<{ opened: string }>('/api/batch/open-folder', { method: 'POST' }),
};
