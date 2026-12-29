import archiver from 'archiver';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BatchSummary } from '../shared/types.js';

export interface BatchDirectories {
  root: string;
  epsDir: string;
  svgDir: string;
  previewsDir: string;
  preflightDir: string;
  logsDir: string;
  summaryDir: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function makeBatchId(date = new Date()): string {
  return `Batch_${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}_${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
}

export async function createBatchDirectories(baseOutputDir: string, batchId: string): Promise<BatchDirectories> {
  const root = path.join(baseOutputDir, batchId);
  const dirs: BatchDirectories = {
    root,
    epsDir: path.join(root, 'EPS'),
    svgDir: path.join(root, 'SVG_Master'),
    previewsDir: path.join(root, 'Previews'),
    preflightDir: path.join(root, 'Preflight_Reports'),
    logsDir: path.join(root, 'Logs'),
    summaryDir: path.join(root, 'Batch_Summary'),
  };
  await Promise.all(Object.values(dirs).map((d) => fs.mkdir(d, { recursive: true })));
  return dirs;
}

export async function writeFileAtomic(targetPath: string, data: string | Buffer): Promise<void> {
  const tmpPath = `${targetPath}.tmp_${process.pid}_${Date.now()}`;
  await fs.writeFile(tmpPath, data);
  await fs.rename(tmpPath, targetPath);
}

export async function writeBatchSummaryFiles(
  summary: BatchSummary,
  dirs: BatchDirectories,
): Promise<{ jsonPath: string; htmlPath: string }> {
  const jsonPath = path.join(dirs.summaryDir, `${summary.batchId}_summary.json`);
  const htmlPath = path.join(dirs.summaryDir, `${summary.batchId}_summary.html`);

  const compactSummary = {
    ...summary,
    jobs: summary.jobs.map((j) => ({
      ...j,
      analysis: j.analysis ? { ...j.analysis, thumbnailDataUrl: undefined } : undefined,
    })),
  };

  await writeFileAtomic(jsonPath, JSON.stringify(compactSummary, null, 2));

  const esc = (s: unknown) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const rows = summary.jobs
    .map((j) => {
      const statusBadge =
        j.state === 'Completed'
          ? 'ok'
          : j.state === 'Completed with Warnings'
            ? 'warn'
            : j.state === 'Failed'
              ? 'fail'
              : 'muted';
      return `<tr>
        <td>${esc(j.originalName)}</td>
        <td><span class="badge ${statusBadge}">${esc(j.state)}</span></td>
        <td>${esc(j.stockStatus)}</td>
        <td>${esc(j.analysis?.category || '-')}</td>
        <td>${esc(j.effectivePresetId || '-')}</td>
        <td>${j.metrics ? j.metrics.pathCount : '-'}</td>
        <td>${j.metrics ? j.metrics.nodeCount : '-'}</td>
        <td>${j.metrics ? `${(j.metrics.epsSizeBytes / 1024).toFixed(1)} KB` : '-'}</td>
        <td>${j.preflight ? (j.preflight.passed ? (j.preflight.hasWarnings ? 'PASS (Warnings)' : 'PASS') : 'FAIL') : '-'}</td>
        <td>${j.error ? esc(j.error) : j.warnings.length ? esc(j.warnings.join(' | ')) : '-'}</td>
      </tr>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>VectorForge Batch Report — ${esc(summary.batchId)}</title>
<style>
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background:#0b0f17; color:#e5e7eb; margin:0; padding:24px; }
  h1 { margin:0 0 8px; font-size:22px; }
  .sub { color:#94a3b8; margin-bottom:20px; font-size:13px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:12px; margin-bottom:24px; }
  .card { background:#111827; border:1px solid #1f2937; border-radius:10px; padding:14px; }
  .k { font-size:11px; text-transform:uppercase; color:#94a3b8; }
  .v { font-size:24px; font-weight:700; margin-top:4px; }
  table { width:100%; border-collapse:collapse; background:#111827; border-radius:10px; overflow:hidden; font-size:12px; }
  th, td { padding:10px 12px; border-bottom:1px solid #1f2937; text-align:left; vertical-align:top; }
  th { background:#0f172a; color:#94a3b8; font-weight:600; }
  .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:600; }
  .ok { background:#064e3b; color:#6ee7b7; }
  .warn { background:#78350f; color:#fcd34d; }
  .fail { background:#7f1d1d; color:#fca5a5; }
  .muted { background:#1e293b; color:#cbd5e1; }
  .note { margin-top:20px; color:#94a3b8; font-size:12px; }
</style>
</head>
<body>
  <h1>VectorForge Batch Summary — ${esc(summary.batchId)}</h1>
  <div class="sub">Mode: ${esc(summary.mode)} · Started: ${esc(summary.startTime)} · Finished: ${esc(summary.completionTime || 'In progress')} · Output: ${esc(summary.outputDir)}</div>
  <div class="grid">
    <div class="card"><div class="k">Total Imported</div><div class="v">${summary.totalImported}</div></div>
    <div class="card"><div class="k">Vectorized</div><div class="v">${summary.vectorizedCount}</div></div>
    <div class="card"><div class="k">Exported EPS</div><div class="v">${summary.exportedCount}</div></div>
    <div class="card"><div class="k">Passed Preflight</div><div class="v" style="color:#34d399">${summary.passedPreflightCount}</div></div>
    <div class="card"><div class="k">Needs Review</div><div class="v" style="color:#fbbf24">${summary.needsManualReviewCount}</div></div>
    <div class="card"><div class="k">Failed</div><div class="v" style="color:#f87171">${summary.failedCount}</div></div>
    <div class="card"><div class="k">Skipped / Cancelled</div><div class="v">${summary.skippedCount + summary.cancelledCount}</div></div>
    <div class="card"><div class="k">Avg Duration</div><div class="v">${(summary.averageDurationMs / 1000).toFixed(2)}s</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Filename</th><th>Job State</th><th>Stock Status</th><th>Category</th><th>Preset</th>
        <th>Paths</th><th>Nodes</th><th>EPS Size</th><th>Preflight</th><th>Notes / Errors</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <p class="note">Advisory notice: Technical EPS preflight validation confirms file integrity, pure-vector content, and Ghostscript rendering. It does not guarantee Adobe Stock editorial/content acceptance or legal originality.</p>
</body>
</html>`;

  await writeFileAtomic(htmlPath, html);
  return { jsonPath, htmlPath };
}

export async function createBatchZipBackup(dirs: BatchDirectories, batchId: string): Promise<string> {
  const zipPath = path.join(dirs.summaryDir, `${batchId}_backup.zip`);
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });
    output.on('close', () => resolve());
    archive.on('error', (err) => reject(err));
    archive.pipe(output);
    archive.directory(dirs.epsDir, 'EPS');
    archive.directory(dirs.svgDir, 'SVG_Master');
    archive.directory(dirs.preflightDir, 'Preflight_Reports');
    archive.finalize();
  });
  return zipPath;
}

export async function createBatchFormatZip(
  dirs: BatchDirectories,
  batchId: string,
  format: 'eps' | 'svg',
  files: Array<{ filePath: string; entryName: string }>,
): Promise<string> {
  if (files.length === 0) {
    throw new Error(`No ${format.toUpperCase()} files available to export.`);
  }
  const suffix = format.toUpperCase();
  const zipPath = path.join(dirs.summaryDir, `${batchId}_${suffix}_${Date.now()}.zip`);
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });
    output.on('close', () => resolve());
    archive.on('error', (err) => reject(err));
    archive.pipe(output);
    for (const file of files) {
      archive.file(file.filePath, { name: file.entryName });
    }
    archive.finalize();
  });
  return zipPath;
}
