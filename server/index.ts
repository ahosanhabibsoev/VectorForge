import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import type { BatchMode, ConcurrencyMode, SheetLayoutSettings, VectorizationSettings } from '../shared/types.js';
import { isSupportedImageFile } from '../engine/imageAnalyzer.js';
import { getGhostscriptVersion } from '../engine/preflight.js';
import { VECTORFORGE_PRESETS } from '../engine/presets.js';
import { BatchQueueManager } from '../engine/queue.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(projectRoot, '..');
const baseOutputDir = path.join(workspaceRoot, 'VectorForge_Output');
const uploadsDir = path.join(baseOutputDir, '.uploads');
const distDir = path.join(projectRoot, 'dist');

await fs.mkdir(uploadsDir, { recursive: true });
await fs.mkdir(baseOutputDir, { recursive: true });

const manager = new BatchQueueManager(baseOutputDir);
const recovery = await manager.loadPersistedState();

const app = express();
app.use(express.json({ limit: '5mb' }));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.png';
    const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 64);
    cb(null, `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${base}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 100 * 1024 * 1024 } });

const sseClients = new Set<express.Response>();
manager.on('update', (summary) => {
  const payload = `data: ${JSON.stringify(summary)}\n\n`;
  for (const res of sseClients) {
    res.write(payload);
  }
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`data: ${JSON.stringify(manager.getSummary())}\n\n`);
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

app.get('/api/meta', async (_req, res) => {
  const gsVersion = await getGhostscriptVersion();
  res.json({
    appName: 'VectorForge',
    version: '1.0.0',
    ghostscriptVersion: gsVersion,
    baseOutputDir,
    presets: VECTORFORGE_PRESETS,
    recovery,
  });
});

app.get('/api/batch', (_req, res) => {
  res.json(manager.getSummary());
});

app.post('/api/batch/new', async (req, res) => {
  try {
    const mode = req.body?.mode as BatchMode | undefined;
    await manager.newBatch(mode);
    res.json(manager.getSummary());
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/batch/mode', (req, res) => {
  const mode = req.body?.mode as BatchMode;
  if (mode !== 'separate' && mode !== 'sheet') {
    res.status(400).json({ error: 'Invalid mode' });
    return;
  }
  manager.mode = mode;
  manager.persistState().catch(() => {});
  res.json(manager.getSummary());
});

app.post('/api/batch/concurrency', (req, res) => {
  const c = req.body?.concurrency as ConcurrencyMode;
  if (c !== 1 && c !== 2 && c !== 4 && c !== 'auto') {
    res.status(400).json({ error: 'Invalid concurrency setting' });
    return;
  }
  manager.concurrency = c;
  manager.persistState().catch(() => {});
  res.json(manager.getSummary());
});

app.post('/api/batch/settings', (req, res) => {
  const settings = (req.body?.settings ?? {}) as Partial<VectorizationSettings>;
  const resetOverrides = Boolean(req.body?.resetOverrides);
  manager.applyGlobalSettings(settings, resetOverrides);
  res.json(manager.getSummary());
});

app.post('/api/batch/sheet-settings', (req, res) => {
  const settings = (req.body?.settings ?? {}) as Partial<SheetLayoutSettings>;
  manager.sheetSettings = { ...manager.sheetSettings, ...settings };
  manager.persistState().catch(() => {});
  res.json(manager.getSummary());
});

function decodeUploadName(raw: string): string {
  try {
    const decoded = Buffer.from(raw, 'latin1').toString('utf8');
    return decoded.includes('\uFFFD') ? raw : decoded;
  } catch {
    return raw;
  }
}

app.post('/api/batch/upload', upload.array('files', 200), async (req, res) => {
  try {
    const files = (req.files as Express.Multer.File[]) || [];
    const items = files
      .map((f) => ({ path: f.path, originalName: decodeUploadName(f.originalname) }))
      .filter((f) => isSupportedImageFile(f.originalName));
    if (items.length === 0) {
      res.status(400).json({ error: 'No supported images (PNG/JPG/JPEG/WebP) were uploaded.' });
      return;
    }
    const added = await manager.addFiles(items);
    res.json({ addedCount: added.length, summary: manager.getSummary() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

async function scanDirectory(dirPath: string, recursive: boolean, out: Array<{ path: string; originalName: string }>): Promise<void> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  for (const ent of entries) {
    const full = path.join(dirPath, ent.name);
    if (ent.isDirectory() && recursive) {
      await scanDirectory(full, true, out);
    } else if (ent.isFile() && isSupportedImageFile(ent.name)) {
      out.push({ path: full, originalName: ent.name });
    }
  }
}

app.post('/api/batch/import-folder', async (req, res) => {
  try {
    const folderPath = String(req.body?.folderPath || '').trim();
    const recursive = Boolean(req.body?.recursive);
    if (!folderPath || !existsSync(folderPath)) {
      res.status(400).json({ error: 'Folder path does not exist on this PC.' });
      return;
    }
    const items: Array<{ path: string; originalName: string }> = [];
    await scanDirectory(folderPath, recursive, items);
    if (items.length === 0) {
      res.status(400).json({ error: 'No supported images (PNG/JPG/JPEG/WebP) found in folder.' });
      return;
    }
    const added = await manager.addFiles(items);
    res.json({ addedCount: added.length, summary: manager.getSummary() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/batch/import-samples', async (_req, res) => {
  const sampleDir = 'C:\\Program Files (x86)\\Vector Magic\\Samples';
  if (!existsSync(sampleDir)) {
    res.status(404).json({ error: 'Vector Magic sample directory not found.' });
    return;
  }
  const items: Array<{ path: string; originalName: string }> = [];
  await scanDirectory(sampleDir, false, items);
  const added = await manager.addFiles(items);
  res.json({ addedCount: added.length, summary: manager.getSummary() });
});

app.post('/api/batch/start', (req, res) => {
  const retryFailedOnly = Boolean(req.body?.retryFailedOnly);
  manager.startBatch(retryFailedOnly).catch((err) => {
    console.error('Batch execution error:', err);
  });
  res.json({ started: true, batchId: manager.batchId });
});

app.post('/api/batch/pause', (_req, res) => {
  manager.pause();
  res.json(manager.getSummary());
});

app.post('/api/batch/resume', (_req, res) => {
  manager.resume();
  res.json(manager.getSummary());
});

app.post('/api/batch/cancel-pending', (_req, res) => {
  manager.cancelPending();
  res.json(manager.getSummary());
});

app.post('/api/batch/cancel-jobs', (req, res) => {
  const jobIds = Array.isArray(req.body?.jobIds) ? req.body.jobIds.map(String) : [];
  manager.cancelJobs(jobIds);
  res.json(manager.getSummary());
});

app.post('/api/batch/skip-jobs', (req, res) => {
  const jobIds = Array.isArray(req.body?.jobIds) ? req.body.jobIds.map(String) : [];
  manager.skipJobs(jobIds);
  res.json(manager.getSummary());
});

app.post('/api/batch/clear-completed', (_req, res) => {
  manager.clearCompleted();
  res.json(manager.getSummary());
});

app.post('/api/batch/reorder', (req, res) => {
  const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds.map(String) : [];
  manager.reorderJobs(orderedIds);
  res.json(manager.getSummary());
});

app.delete('/api/jobs/:jobId', (req, res) => {
  manager.removeJob(req.params.jobId);
  res.json(manager.getSummary());
});

app.patch('/api/jobs/:jobId/settings', (req, res) => {
  const updated = manager.updateJobOverride(req.params.jobId, req.body?.override);
  if (!updated) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  res.json(manager.getSummary());
});

app.post('/api/duplicates/:groupId/resolve', (req, res) => {
  const action = req.body?.action as 'keep-both' | 'skip-duplicate' | 'remove-duplicate';
  manager.resolveDuplicate(req.params.groupId, action);
  res.json(manager.getSummary());
});

app.post('/api/batch/generate-sheet', async (_req, res) => {
  try {
    await manager.generateCombinedSheet();
    res.json(manager.getSummary());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/batch/zip', async (_req, res) => {
  try {
    const zipPath = await manager.createZipBackup();
    res.json({ zipPath, downloadUrl: `/api/batches/${manager.batchId}/files/Batch_Summary/${encodeURIComponent(path.basename(zipPath))}` });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/batch/export-zip', async (req, res) => {
  try {
    const format = req.body?.format === 'svg' ? 'svg' : req.body?.format === 'eps' ? 'eps' : null;
    if (!format) {
      res.status(400).json({ error: 'Format must be "svg" or "eps".' });
      return;
    }
    const jobIds = Array.isArray(req.body?.jobIds) ? req.body.jobIds.map(String) : undefined;
    const { zipPath, fileCount } = await manager.createFormatZip(format, jobIds);
    res.json({
      zipPath,
      fileCount,
      downloadUrl: `/api/batches/${manager.batchId}/files/Batch_Summary/${encodeURIComponent(path.basename(zipPath))}`,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/batch/open-folder', (_req, res) => {
  const dir = manager.dirs?.root ?? baseOutputDir;
  if (process.platform === 'win32') {
    execFile('explorer.exe', [dir]);
  } else if (process.platform === 'darwin') {
    execFile('open', [dir]);
  } else {
    execFile('xdg-open', [dir]);
  }
  res.json({ opened: dir });
});

app.get('/api/jobs/:jobId/source', async (req, res) => {
  const job = manager.jobs.find((j) => j.id === req.params.jobId);
  if (!job || !existsSync(job.originalPath)) {
    res.status(404).end();
    return;
  }
  res.sendFile(path.resolve(job.originalPath), { dotfiles: 'allow' });
});

app.get('/api/batches/:batchId/files/:folder/:filename', (req, res) => {
  const { batchId, folder, filename } = req.params;
  const allowedFolders = new Set(['EPS', 'SVG_Master', 'Previews', 'Preflight_Reports', 'Logs', 'Batch_Summary']);
  if (!allowedFolders.has(folder) || filename.includes('..') || batchId.includes('..')) {
    res.status(400).end();
    return;
  }
  const target = path.resolve(baseOutputDir, batchId, folder, filename);
  if (!existsSync(target)) {
    res.status(404).end();
    return;
  }
  if (req.query.download === '1') {
    res.download(target, filename, { dotfiles: 'allow' });
  } else {
    res.sendFile(target, { dotfiles: 'allow' });
  }
});

if (existsSync(distDir)) {
  app.use(express.static(distDir, { dotfiles: 'allow' }));
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'), { dotfiles: 'allow' });
  });
}

const PORT = Number(process.env.PORT || 4177);
app.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`\n  VectorForge server ready at ${url}`);
  console.log(`  Output directory: ${baseOutputDir}\n`);
  if (process.argv.includes('--open')) {
    if (process.platform === 'win32') {
      const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
      const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
      if (existsSync(edge)) execFile(edge, [`--app=${url}`]);
      else if (existsSync(chrome)) execFile(chrome, [`--app=${url}`]);
      else execFile('cmd.exe', ['/c', 'start', '', url]);
    } else if (process.platform === 'darwin') {
      execFile('open', [url]);
    } else {
      execFile('xdg-open', [url]);
    }
  }
});
