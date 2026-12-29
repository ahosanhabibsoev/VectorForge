import { api } from './api.js';

export type DownloadFormat = 'svg' | 'eps' | 'zip';

export interface DownloadItem {
  url: string;
  filename: string;
  jobId?: string;
}

export interface DownloadResult {
  status: 'saved' | 'fallback' | 'cancelled' | 'error';
  count?: number;
  folderName?: string;
  error?: string;
}

interface SavePickerOptions {
  suggestedName?: string;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}

interface FileSystemWritableLike {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
}

interface FileSystemFileHandleLike {
  createWritable(): Promise<FileSystemWritableLike>;
}

interface FileSystemDirectoryHandleLike {
  name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandleLike>;
}

type WindowWithPickers = Window & {
  showSaveFilePicker?: (options?: SavePickerOptions) => Promise<FileSystemFileHandleLike>;
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandleLike>;
};

const FORMAT_TYPES: Record<DownloadFormat, Array<{ description: string; accept: Record<string, string[]> }>> = {
  svg: [{ description: 'SVG Vector Image', accept: { 'image/svg+xml': ['.svg'] } }],
  eps: [{ description: 'EPS Vector File', accept: { 'application/postscript': ['.eps'] } }],
  zip: [{ description: 'ZIP Archive', accept: { 'application/zip': ['.zip'] } }],
};

function triggerBrowserDownload(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url.includes('?') ? `${url}&download=1` : `${url}?download=1`;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function isSecurityError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'SecurityError';
}

export function supportsFolderPicker(): boolean {
  const win = window as WindowWithPickers;
  return typeof win.showDirectoryPicker === 'function';
}

// Uses the native Save As dialog when available, otherwise falls back to a browser download.
export async function downloadSingleFile(
  url: string,
  filename: string,
  format: DownloadFormat,
): Promise<DownloadResult> {
  const win = window as WindowWithPickers;

  if (typeof win.showSaveFilePicker === 'function') {
    let fileHandle: FileSystemFileHandleLike | null = null;
    try {
      fileHandle = await win.showSaveFilePicker({
        suggestedName: filename,
        types: FORMAT_TYPES[format],
      });
    } catch (err) {
      if (isAbortError(err)) return { status: 'cancelled' };
      if (!isSecurityError(err)) {
        return { status: 'error', error: err instanceof Error ? err.message : String(err) };
      }
      // Fall back when the picker can't open (e.g. expired user gesture)
      fileHandle = null;
    }

    if (fileHandle) {
      try {
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error(`Failed to fetch ${filename} (${response.status})`);
        }
        const blob = await response.blob();
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
        return { status: 'saved', count: 1 };
      } catch (err) {
        return { status: 'error', error: err instanceof Error ? err.message : String(err) };
      }
    }
  }

  // Fallback for browsers without showSaveFilePicker
  triggerBrowserDownload(url, filename);
  return { status: 'fallback', count: 1 };
}

// Writes all files into a user-selected directory, or falls back to a single ZIP download.
export async function downloadBatchFiles(
  items: DownloadItem[],
  format: 'svg' | 'eps',
  onProgress?: (done: number, total: number) => void,
): Promise<DownloadResult> {
  if (items.length === 0) {
    return { status: 'error', error: `No ${format.toUpperCase()} files are ready to download.` };
  }

  const win = window as WindowWithPickers;

  if (typeof win.showDirectoryPicker === 'function') {
    let dirHandle: FileSystemDirectoryHandleLike | null = null;
    try {
      dirHandle = await win.showDirectoryPicker({
        mode: 'readwrite',
        id: `vectorforge-${format}-export`,
      });
    } catch (err) {
      if (isAbortError(err)) return { status: 'cancelled' };
      if (!isSecurityError(err)) {
        return { status: 'error', error: err instanceof Error ? err.message : String(err) };
      }
      // Fall back to ZIP download
      dirHandle = null;
    }

    if (dirHandle) {
      let savedCount = 0;
      let lastError = '';
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        try {
          const response = await fetch(item.url);
          if (!response.ok) {
            throw new Error(`HTTP ${response.status} for ${item.filename}`);
          }
          const blob = await response.blob();
          const fileHandle = await dirHandle.getFileHandle(item.filename, { create: true });
          const writable = await fileHandle.createWritable();
          await writable.write(blob);
          await writable.close();
          savedCount++;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
        onProgress?.(i + 1, items.length);
      }

      if (savedCount === 0) {
        return { status: 'error', error: lastError || `Failed to save ${format.toUpperCase()} files.` };
      }
      return {
        status: 'saved',
        count: savedCount,
        folderName: dirHandle.name,
        error: savedCount < items.length ? lastError : undefined,
      };
    }
  }

  // Fallback: download a single format-specific ZIP
  try {
    const jobIds = items.map((i) => i.jobId).filter((id): id is string => Boolean(id));
    const res = await api.createFormatZip(format, jobIds.length > 0 ? jobIds : undefined);
    const zipName = decodeURIComponent(res.downloadUrl.split('/').pop() || `vectorforge_${format}.zip`);
    triggerBrowserDownload(res.downloadUrl, zipName);
    return { status: 'fallback', count: res.fileCount };
  } catch (err) {
    return { status: 'error', error: err instanceof Error ? err.message : String(err) };
  }
}
