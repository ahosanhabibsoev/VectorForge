import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Play,
  Pause,
  RotateCcw,
  Upload,
  Trash2,
  Grid,
  List,
  Layers,
  AlertTriangle,
  CheckCircle2,
  Archive,
  FileText,
  Sparkles,
  Sliders,
  XCircle,
  SkipForward,
  RefreshCw,
  Download,
} from 'lucide-react';
import type { BatchSummary, ConcurrencyMode, VectorJob } from '../shared/types.js';
import type { AppMeta } from './api.js';
import { api } from './api.js';
import type { DownloadFormat } from './download.js';
import { downloadBatchFiles, downloadSingleFile } from './download.js';
import { ComparisonModal } from './components/ComparisonModal.js';
import { SettingsPanel } from './components/SettingsPanel.js';
import { SheetLayoutPanel } from './components/SheetLayoutPanel.js';
import { SimilarityModal } from './components/SimilarityModal.js';

function statusBadgeClass(state: VectorJob['state']): string {
  if (state === 'Completed') return 'b-ok';
  if (state === 'Completed with Warnings') return 'b-warn';
  if (state === 'Failed') return 'b-fail';
  if (['Analyzing', 'Preprocessing', 'Tracing', 'Optimizing', 'SVG Generating', 'EPS Exporting', 'Validating'].includes(state)) {
    return 'b-info';
  }
  return 'b-muted';
}

export default function App() {
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [batch, setBatch] = useState<BatchSummary | null>(null);
  const [view, setView] = useState<'grid' | 'table'>('grid');
  const [sideTab, setSideTab] = useState<'settings' | 'sheet'>('settings');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [catFilter, setCatFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'order' | 'name' | 'status'>('order');
  const [dragging, setDragging] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [folderInput, setFolderInput] = useState('');
  const [recursive, setRecursive] = useState(false);
  const [showFolderBox, setShowFolderBox] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'svg' | 'eps' | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3800);
  };

  const handleSingleDownload = async (url: string, filename: string, format: DownloadFormat) => {
    const res = await downloadSingleFile(url, filename, format);
    if (res.status === 'saved') flash(`Saved ${filename}.`);
    else if (res.status === 'fallback') flash(`Downloading ${filename}...`);
    else if (res.status === 'error') flash(`Download failed: ${res.error}`);
  };

  const handleBatchDownload = async (targetJobs: VectorJob[], format: 'svg' | 'eps') => {
    const items = targetJobs
      .map((j) => {
        const url = format === 'eps' ? j.outputs.epsUrl : j.outputs.svgUrl;
        return url ? { url, filename: `${j.safeBaseName}.${format}`, jobId: j.id } : null;
      })
      .filter((item): item is { url: string; filename: string; jobId: string } => item !== null);

    if (items.length === 0) {
      flash(`No ${format.toUpperCase()} files available to download.`);
      return;
    }

    setExportingFormat(format);
    try {
      const res = await downloadBatchFiles(items, format, (done, total) => {
        setToast(`Saving ${format.toUpperCase()} files (${done}/${total})...`);
      });
      if (res.status === 'saved') {
        const folderLabel = res.folderName ? ` to "${res.folderName}"` : '';
        flash(
          res.error
            ? `Saved ${res.count}/${items.length} ${format.toUpperCase()} file(s)${folderLabel}. (${res.error})`
            : `Saved ${res.count} ${format.toUpperCase()} file(s)${folderLabel}!`,
        );
      } else if (res.status === 'fallback') {
        flash(`Downloaded ${res.count} ${format.toUpperCase()} file(s) as a ZIP archive.`);
      } else if (res.status === 'error') {
        flash(`Batch download failed: ${res.error}`);
      }
    } finally {
      setExportingFormat(null);
    }
  };

  useEffect(() => {
    api.getMeta().then(setMeta).catch(() => {});
    api.getBatch().then(setBatch).catch(() => {});

    const es = new EventSource('/api/events');
    es.onmessage = (ev) => {
      try {
        setBatch(JSON.parse(ev.data) as BatchSummary);
      } catch {
        // ignore
      }
    };
    return () => es.close();
  }, []);

  const jobs = batch?.jobs ?? [];
  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = jobs.filter((j) => {
      if (q && !j.originalName.toLowerCase().includes(q)) return false;
      if (statusFilter !== 'all' && j.state !== statusFilter) return false;
      if (catFilter !== 'all' && j.analysis?.category !== catFilter) return false;
      return true;
    });
    if (sortBy === 'name') list.sort((a, b) => a.originalName.localeCompare(b.originalName));
    else if (sortBy === 'status') list.sort((a, b) => a.state.localeCompare(b.state));
    else list.sort((a, b) => a.orderIndex - b.orderIndex);
    return list;
  }, [jobs, search, statusFilter, catFilter, sortBy]);

  const activeJob = jobs.find((j) => j.id === activeJobId) ?? null;

  const overallProgress = useMemo(() => {
    if (jobs.length === 0) return 0;
    const sum = jobs.reduce((acc, j) => {
      if (['Completed', 'Completed with Warnings', 'Failed', 'Skipped', 'Cancelled'].includes(j.state)) return acc + 100;
      return acc + j.progress;
    }, 0);
    return Math.round(sum / jobs.length);
  }, [jobs]);

  const unresolvedDupCount = (batch?.duplicates ?? []).filter((d) => !d.resolvedAction).length;
  const isRunning = batch?.status === 'running';
  const isPaused = batch?.status === 'paused';

  const epsReadyJobs = useMemo(() => jobs.filter((j) => Boolean(j.outputs.epsUrl)), [jobs]);
  const svgReadyJobs = useMemo(() => jobs.filter((j) => Boolean(j.outputs.svgUrl)), [jobs]);
  const selectedEpsJobs = useMemo(() => epsReadyJobs.filter((j) => selectedIds.has(j.id)), [epsReadyJobs, selectedIds]);
  const selectedSvgJobs = useMemo(() => svgReadyJobs.filter((j) => selectedIds.has(j.id)), [svgReadyJobs, selectedIds]);

  const handleUpload = async (files: FileList | File[]) => {
    if (!files.length) return;
    try {
      const res = await api.uploadFiles(files);
      setBatch(res.summary);
      flash(`Imported ${res.addedCount} image(s).`);
    } catch (err) {
      flash(`Upload error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleFolderImport = async () => {
    if (!folderInput.trim()) return;
    try {
      const res = await api.importFolder(folderInput.trim(), recursive);
      setBatch(res.summary);
      setShowFolderBox(false);
      flash(`Imported ${res.addedCount} image(s) from folder.`);
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    if (selectedIds.size === filteredJobs.length && filteredJobs.length > 0) setSelectedIds(new Set());
    else setSelectedIds(new Set(filteredJobs.map((j) => j.id)));
  };

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files?.length) handleUpload(e.dataTransfer.files);
      }}
    >
      {/* Header */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo" style={{ padding: 0, overflow: 'hidden', background: 'transparent' }}>
            <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ width: '100%', height: '100%', display: 'block' }} aria-hidden="true">
              <rect width="64" height="64" fill="#000000"/>
              <rect x="2" y="2" width="60" height="60" stroke="#FFFFFF" strokeOpacity="0.25" strokeWidth="2"/>
              <path d="M32 10L51 21V43L32 54L13 43V21L32 10Z" stroke="#FFFFFF" strokeWidth="3.5" strokeLinejoin="miter"/>
              <path d="M32 21L41 26.5V37.5L32 43L23 37.5V26.5L32 21Z" fill="#D71921"/>
              <rect x="29" y="29" width="6" height="6" fill="#FFFFFF"/>
            </svg>
          </div>
          <div>
            <div className="brand-title">VectorForge <span style={{ fontSize: 10, color: '#38bdf8', fontWeight: 600 }}>ADOBE STOCK EPS EDITION</span></div>
            <div className="brand-sub">
              {meta?.ghostscriptVersion ? `Ghostscript ${meta.ghostscriptVersion} Ready` : 'Ghostscript checking...'} · Batch: {batch?.batchId || '...'} · RAM: {batch?.memoryUsageMb ?? 0} MB · Workers: {batch?.effectiveWorkers ?? 1}
            </div>
          </div>
        </div>

        <div className="mode-switch">
          <button
            className={`mode-btn ${batch?.mode !== 'sheet' ? 'active' : ''}`}
            onClick={() => api.setMode('separate').then(setBatch)}
          >
            Mode A · Separate Assets
          </button>
          <button
            className={`mode-btn ${batch?.mode === 'sheet' ? 'active' : ''}`}
            onClick={() => {
              api.setMode('sheet').then(setBatch);
              setSideTab('sheet');
            }}
          >
            <Layers size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            Mode B · Vector Sheet
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <select
            className="select"
            value={String(batch?.concurrency ?? 1)}
            title="Processing concurrency"
            onChange={(e) => {
              const v = e.target.value === 'auto' ? 'auto' : (Number(e.target.value) as ConcurrencyMode);
              api.setConcurrency(v).then(setBatch);
            }}
          >
            <option value="1">1 Worker (Safe)</option>
            <option value="2">2 Workers</option>
            <option value="4">4 Workers</option>
            <option value="auto">Auto Workers</option>
          </select>
          <button className="btn" onClick={() => api.openFolder().then(() => flash('Opened output folder.'))}>
            <FolderOpen size={14} /> Output Folder
          </button>
          <button className="btn" onClick={() => api.newBatch().then((s) => { setBatch(s); setSelectedIds(new Set()); flash('Started a fresh batch.'); })} disabled={isRunning}>
            <RefreshCw size={14} /> New Batch
          </button>
        </div>
      </header>

      {/* Summary metrics */}
      <section className="kpi-strip">
        <div className="kpi"><div className="kpi-label">Total Imported</div><div className="kpi-val">{batch?.totalImported ?? 0}</div></div>
        <div className="kpi"><div className="kpi-label">Waiting / Ready</div><div className="kpi-val">{batch?.waitingCount ?? 0}</div></div>
        <div className="kpi"><div className="kpi-label">Processing</div><div className="kpi-val c-accent">{batch?.processingCount ?? 0}</div></div>
        <div className="kpi"><div className="kpi-label">Passed Preflight</div><div className="kpi-val c-ok">{batch?.passedPreflightCount ?? 0}</div></div>
        <div className="kpi"><div className="kpi-label">Warnings / Review</div><div className="kpi-val c-warn">{batch?.warningCount ?? 0}</div></div>
        <div className="kpi"><div className="kpi-label">Failed</div><div className="kpi-val c-fail">{batch?.failedCount ?? 0}</div></div>
        <div className="kpi"><div className="kpi-label">Avg Time</div><div className="kpi-val">{batch && batch.averageDurationMs > 0 ? `${(batch.averageDurationMs / 1000).toFixed(2)}s` : '-'}</div></div>
      </section>

      {/* Alerts */}
      {meta?.recovery.recovered && meta.recovery.interruptedCount > 0 && (
        <div className="alert alert-info">
          <span>Recovered previous batch with {meta.recovery.interruptedCount} interrupted job(s) safely marked for retry.</span>
        </div>
      )}
      {batch?.memoryWarning && (
        <div className="alert alert-warn"><span>{batch.memoryWarning}</span></div>
      )}
      {toast && (
        <div className="alert alert-info"><span>{toast}</span></div>
      )}

      {/* Workspace */}
      <div className="main-area">
        <main className="workspace">
          {/* File import bar */}
          <div className={`dropzone-bar ${dragging ? 'dragging' : ''}`}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Upload size={18} color="#38bdf8" />
              <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>Drop 25–30+ PNG / JPG / JPEG / WebP images here</div>
                <div style={{ fontSize: 11, color: '#94a3b8' }}>No artificial 30-file limit. Originals are never overwritten.</div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept=".png,.jpg,.jpeg,.webp"
                hidden
                onChange={(e) => {
                  if (e.target.files) handleUpload(e.target.files);
                  e.target.value = '';
                }}
              />
              <button className="btn btn-primary" onClick={() => fileRef.current?.click()}>
                <Upload size={14} /> Select Images
              </button>
              <button className="btn" onClick={() => setShowFolderBox((v) => !v)}>
                <FolderOpen size={14} /> Import Folder
              </button>
              <button
                className="btn"
                onClick={async () => {
                  try {
                    const res = await api.importSamples();
                    setBatch(res.summary);
                    flash(`Loaded ${res.addedCount} Vector Magic sample image(s)!`);
                  } catch (err) {
                    flash(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                <Sparkles size={14} /> Load Samples
              </button>
              {batch && batch.duplicates.length > 0 && (
                <button className="btn btn-warn" onClick={() => setShowDuplicates(true)}>
                  <AlertTriangle size={14} /> Duplicates ({unresolvedDupCount || batch.duplicates.length})
                </button>
              )}
            </div>
          </div>

          {showFolderBox && (
            <div style={{ margin: '0 18px 8px', display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                className="input"
                style={{ flex: 1 }}
                placeholder="e.g. C:\Users\You\Pictures\icons_batch"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
              />
              <label style={{ fontSize: 11, color: '#94a3b8', display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={recursive} onChange={(e) => setRecursive(e.target.checked)} /> Recursive
              </label>
              <button className="btn btn-primary" onClick={handleFolderImport}>Scan & Import</button>
            </div>
          )}

          {/* Filters & bulk actions */}
          <div className="toolbar">
            <div className="toolbar-group">
              <input className="input" placeholder="Search filename..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 170 }} />
              <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="all">All Statuses</option>
                <option value="Ready">Ready</option>
                <option value="Waiting">Waiting</option>
                <option value="Completed">Completed</option>
                <option value="Completed with Warnings">With Warnings</option>
                <option value="Failed">Failed</option>
                <option value="Skipped">Skipped</option>
                <option value="Cancelled">Cancelled</option>
              </select>
              <select className="select" value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                <option value="all">All Categories</option>
                <option value="Logo-like Artwork">Logo-like</option>
                <option value="Flat Illustration">Flat Illustration</option>
                <option value="Icon">Icon</option>
                <option value="Drawing">Drawing</option>
                <option value="Scan">Scan</option>
                <option value="Photograph">Photograph</option>
                <option value="Mixed Artwork">Mixed</option>
              </select>
              <select className="select" value={sortBy} onChange={(e) => setSortBy(e.target.value as 'order' | 'name' | 'status')}>
                <option value="order">Sort: Upload Order</option>
                <option value="name">Sort: Filename</option>
                <option value="status">Sort: Status</option>
              </select>
            </div>

            <div className="toolbar-group">
              <button className="btn btn-sm" onClick={selectAllFiltered}>
                {selectedIds.size > 0 && selectedIds.size === filteredJobs.length ? 'Deselect All' : 'Select All'}
              </button>
              {selectedIds.size > 0 && (
                <>
                  {selectedEpsJobs.length > 0 && (
                    <button
                      className="btn btn-sm btn-success"
                      disabled={exportingFormat !== null}
                      title="Download selected EPS files to a chosen folder"
                      onClick={() => handleBatchDownload(selectedEpsJobs, 'eps')}
                    >
                      <Download size={12} /> EPS ({selectedEpsJobs.length})
                    </button>
                  )}
                  {selectedSvgJobs.length > 0 && (
                    <button
                      className="btn btn-sm"
                      disabled={exportingFormat !== null}
                      title="Download selected SVG files to a chosen folder"
                      onClick={() => handleBatchDownload(selectedSvgJobs, 'svg')}
                    >
                      <Download size={12} /> SVG ({selectedSvgJobs.length})
                    </button>
                  )}
                  <button className="btn btn-sm" onClick={() => { api.skipJobs([...selectedIds]).then(setBatch); setSelectedIds(new Set()); }}>
                    <SkipForward size={12} /> Skip ({selectedIds.size})
                  </button>
                  <button className="btn btn-sm btn-danger" onClick={async () => {
                    for (const id of selectedIds) await api.removeJob(id);
                    setSelectedIds(new Set());
                    api.getBatch().then(setBatch);
                  }}>
                    <Trash2 size={12} /> Remove ({selectedIds.size})
                  </button>
                </>
              )}
              <button className={`btn btn-sm ${view === 'grid' ? 'btn-primary' : ''}`} onClick={() => setView('grid')}><Grid size={13} /></button>
              <button className={`btn btn-sm ${view === 'table' ? 'btn-primary' : ''}`} onClick={() => setView('table')}><List size={13} /></button>
            </div>
          </div>

          {/* Job list */}
          <div className="scroll-body">
            {batch?.combinedSheetEpsPath && (
              <div className="alert alert-info" style={{ margin: '0 0 12px', borderColor: '#22c55e', background: 'rgba(34,197,94,0.12)', color: '#bbf7d0' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={16} />
                  <strong>Combined Vector Sheet Ready!</strong> (Preflight: {batch.combinedSheetPreflight?.passed ? 'PASS' : 'REVIEW'})
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    className="btn btn-sm btn-success"
                    onClick={() =>
                      handleSingleDownload(
                        `/api/batches/${batch.batchId}/files/EPS/${encodeURIComponent(batch.batchId + '_COMBINED_SHEET.eps')}`,
                        `${batch.batchId}_COMBINED_SHEET.eps`,
                        'eps',
                      )
                    }
                  >
                    <Download size={12} /> Download Sheet EPS
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      handleSingleDownload(
                        `/api/batches/${batch.batchId}/files/SVG_Master/${encodeURIComponent(batch.batchId + '_COMBINED_SHEET.svg')}`,
                        `${batch.batchId}_COMBINED_SHEET.svg`,
                        'svg',
                      )
                    }
                  >
                    <Download size={12} /> Download Sheet SVG
                  </button>
                </div>
              </div>
            )}

            {filteredJobs.length === 0 ? (
              <div className="empty-state">
                <Upload size={36} style={{ opacity: 0.5, marginBottom: 10 }} />
                <div style={{ fontSize: 15, fontWeight: 700, color: '#cbd5e1' }}>No images in this batch yet</div>
                <div style={{ marginTop: 6 }}>Click <strong>Select Images</strong>, drag &amp; drop 25–30+ raster files, or click <strong>Load Samples</strong> to test immediately.</div>
              </div>
            ) : view === 'grid' ? (
              <div className="card-grid">
                {filteredJobs.map((j) => (
                  <div key={j.id} className={`job-card ${selectedIds.has(j.id) ? 'selected' : ''}`}>
                    <div className="thumb-wrap" onClick={() => setActiveJobId(j.id)}>
                      <input
                        type="checkbox"
                        className="thumb-check"
                        checked={selectedIds.has(j.id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSelect(j.id)}
                      />
                      <span className={`badge thumb-badge ${statusBadgeClass(j.state)}`}>{j.state}</span>
                      {(j.outputs.previewUrl || j.analysis?.thumbnailDataUrl) ? (
                        <img src={j.outputs.previewUrl || j.analysis?.thumbnailDataUrl} alt={j.originalName} />
                      ) : (
                        <span style={{ color: '#64748b', fontSize: 11 }}>No Preview</span>
                      )}
                    </div>
                    <div className="job-meta">
                      <div className="job-name" title={j.originalName}>{j.originalName}</div>
                      <div className="job-sub">
                        <span>{j.analysis ? `${j.analysis.width}×${j.analysis.height} ${j.analysis.format.toUpperCase()}` : '-'}</span>
                        <span>{j.analysis?.category || '-'}</span>
                      </div>
                      <div className="progress-bar" style={{ margin: '2px 0' }}><div className="progress-fill" style={{ width: `${j.progress}%` }} /></div>
                      <div className="job-sub" style={{ minHeight: 15, overflow: 'hidden' }}>
                        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {j.metrics ? `${j.metrics.nodeCount} nodes · ${j.metrics.colorCount}c` : j.currentStage}
                        </span>
                        <span style={{ flexShrink: 0 }}>{j.metrics ? `${(j.metrics.epsSizeBytes / 1024).toFixed(1)} KB` : ''}</span>
                      </div>
                      {j.error && <div style={{ fontSize: 10, lineHeight: 1.3, color: '#f87171', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={j.error}>⚠ {j.error}</div>}
                      <div className="job-actions">
                        <button className="btn btn-sm" onClick={() => setActiveJobId(j.id)}>Inspect</button>
                        {j.outputs.epsUrl && (
                          <button
                            className="btn btn-sm btn-success"
                            title="Choose folder and download EPS"
                            onClick={() => handleSingleDownload(j.outputs.epsUrl!, `${j.safeBaseName}.eps`, 'eps')}
                          >
                            EPS
                          </button>
                        )}
                        {j.outputs.svgUrl && (
                          <button
                            className="btn btn-sm"
                            title="Choose folder and download SVG"
                            onClick={() => handleSingleDownload(j.outputs.svgUrl!, `${j.safeBaseName}.svg`, 'svg')}
                          >
                            SVG
                          </button>
                        )}
                        <button className="btn btn-sm" title="Remove" onClick={() => api.removeJob(j.id).then(setBatch)}><Trash2 size={11} /></button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 28 }}><input type="checkbox" checked={selectedIds.size === filteredJobs.length && filteredJobs.length > 0} onChange={selectAllFiltered} /></th>
                    <th>Filename</th>
                    <th>Status</th>
                    <th>Category</th>
                    <th>Preset</th>
                    <th>Paths / Nodes</th>
                    <th>Fidelity</th>
                    <th>EPS Size</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredJobs.map((j) => (
                    <tr key={j.id}>
                      <td><input type="checkbox" checked={selectedIds.has(j.id)} onChange={() => toggleSelect(j.id)} /></td>
                      <td><strong>{j.originalName}</strong>{j.error && <div style={{ fontSize: 10, color: '#f87171' }}>{j.error}</div>}</td>
                      <td><span className={`badge ${statusBadgeClass(j.state)}`}>{j.state}</span></td>
                      <td>{j.analysis?.category || '-'}</td>
                      <td>{j.effectivePresetId || '-'}</td>
                      <td>{j.metrics ? `${j.metrics.pathCount} / ${j.metrics.nodeCount}` : '-'}</td>
                      <td>{j.metrics?.renderingSimilarityScore != null ? `${j.metrics.renderingSimilarityScore}%` : '-'}</td>
                      <td>{j.metrics ? `${(j.metrics.epsSizeBytes / 1024).toFixed(1)} KB` : '-'}</td>
                      <td style={{ display: 'flex', gap: 4 }}>
                        <button className="btn btn-sm" onClick={() => setActiveJobId(j.id)}>Compare</button>
                        {j.outputs.epsUrl && (
                          <button
                            className="btn btn-sm btn-success"
                            title="Choose folder and download EPS"
                            onClick={() => handleSingleDownload(j.outputs.epsUrl!, `${j.safeBaseName}.eps`, 'eps')}
                          >
                            EPS
                          </button>
                        )}
                        {j.outputs.svgUrl && (
                          <button
                            className="btn btn-sm"
                            title="Choose folder and download SVG"
                            onClick={() => handleSingleDownload(j.outputs.svgUrl!, `${j.safeBaseName}.svg`, 'svg')}
                          >
                            SVG
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </main>

        {/* Sidebar */}
        <aside className="side-panel">
          <div className="side-tabs">
            <button className={`side-tab ${sideTab === 'settings' ? 'active' : ''}`} onClick={() => setSideTab('settings')}>
              <Sliders size={12} style={{ marginRight: 4, verticalAlign: -2 }} /> Global Settings
            </button>
            <button className={`side-tab ${sideTab === 'sheet' ? 'active' : ''}`} onClick={() => setSideTab('sheet')}>
              <Layers size={12} style={{ marginRight: 4, verticalAlign: -2 }} /> Sheet Layout
            </button>
          </div>
          <div className="side-scroll">
            {batch && meta && sideTab === 'settings' && (
              <SettingsPanel
                settings={batch.globalSettings}
                presets={meta.presets}
                onChange={(patch) => api.updateGlobalSettings(patch, false).then(setBatch)}
                onApplyAll={() => api.updateGlobalSettings(batch.globalSettings, true).then((s) => { setBatch(s); flash('Applied global settings to all jobs.'); })}
              />
            )}
            {batch && sideTab === 'sheet' && (
              <SheetLayoutPanel
                sheet={batch.sheetSettings}
                onChange={(patch) => api.updateSheetSettings(patch).then(setBatch)}
                canRegenerate={batch.completedCount + batch.warningCount > 0}
                onRegenerate={async () => {
                  try {
                    const s = await api.generateSheet();
                    setBatch(s);
                    flash('Combined Vector Sheet rebuilt and preflight-checked!');
                  } catch (err) {
                    flash(err instanceof Error ? err.message : String(err));
                  }
                }}
              />
            )}
          </div>
        </aside>
      </div>

      {/* Queue controls */}
      <footer className="bottom-bar">
        <div className="overall-progress">
          <div className="field-row" style={{ marginBottom: 4 }}>
            <span style={{ fontWeight: 600, fontSize: 12 }}>Batch Status: {batch?.status?.toUpperCase() || 'IDLE'}</span>
            <span style={{ color: '#38bdf8', fontWeight: 700 }}>{overallProgress}%</span>
          </div>
          <div className="progress-bar" style={{ height: 7 }}><div className="progress-fill" style={{ width: `${overallProgress}%` }} /></div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {!isRunning && !isPaused && (
            <button className="btn btn-primary" disabled={(batch?.waitingCount ?? 0) === 0} onClick={() => api.startBatch(false).then(() => flash('Batch started!'))}>
              <Play size={14} /> START BATCH ({batch?.waitingCount ?? 0})
            </button>
          )}
          {isRunning && (
            <button className="btn btn-warn" onClick={() => api.pause().then(setBatch)}>
              <Pause size={14} /> Pause
            </button>
          )}
          {isPaused && (
            <button className="btn btn-success" onClick={() => api.resume().then(setBatch)}>
              <Play size={14} /> Resume
            </button>
          )}
          {(isRunning || isPaused) && (
            <button className="btn btn-danger" onClick={() => api.cancelPending().then(setBatch)}>
              <XCircle size={14} /> Cancel Pending
            </button>
          )}
          {(batch?.failedCount ?? 0) + (batch?.cancelledCount ?? 0) > 0 && !isRunning && (
            <button className="btn btn-warn" onClick={() => api.startBatch(true).then(() => flash('Retrying failed/cancelled jobs...'))}>
              <RotateCcw size={14} /> Retry Failed ({(batch?.failedCount ?? 0) + (batch?.cancelledCount ?? 0)})
            </button>
          )}
          {(epsReadyJobs.length > 0 || svgReadyJobs.length > 0) && (
            <>
              {epsReadyJobs.length > 0 && (
                <button
                  className="btn btn-success"
                  disabled={exportingFormat !== null}
                  title="Choose a folder and save all EPS files in one click"
                  onClick={() => handleBatchDownload(epsReadyJobs, 'eps')}
                >
                  <Download size={14} /> {exportingFormat === 'eps' ? 'Saving EPS...' : `All EPS (${epsReadyJobs.length})`}
                </button>
              )}
              {svgReadyJobs.length > 0 && (
                <button
                  className="btn btn-primary"
                  disabled={exportingFormat !== null}
                  title="Choose a folder and save all SVG files in one click"
                  onClick={() => handleBatchDownload(svgReadyJobs, 'svg')}
                >
                  <Download size={14} /> {exportingFormat === 'svg' ? 'Saving SVG...' : `All SVG (${svgReadyJobs.length})`}
                </button>
              )}
            </>
          )}
          {(batch?.completedCount ?? 0) + (batch?.warningCount ?? 0) > 0 && (
            <>
              <button className="btn" onClick={() => api.clearCompleted().then(setBatch)}>Clear Completed</button>
              <button
                className="btn"
                onClick={async () => {
                  try {
                    const res = await api.createZip();
                    const zipName = decodeURIComponent(res.downloadUrl.split('/').pop() || `${batch?.batchId || 'vectorforge'}_backup.zip`);
                    await handleSingleDownload(res.downloadUrl, zipName, 'zip');
                  } catch (err) {
                    flash(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                <Archive size={14} /> ZIP Backup
              </button>
              {batch?.summaryHtmlPath && (
                <a className="btn" href={`/api/batches/${batch.batchId}/files/Batch_Summary/${encodeURIComponent(batch.batchId + '_summary.html')}`} target="_blank" rel="noreferrer">
                  <FileText size={14} /> HTML Report
                </a>
              )}
            </>
          )}
        </div>
      </footer>

      {/* Modals */}
      {activeJob && batch && meta && (
        <ComparisonModal
          job={activeJob}
          globalSettings={batch.globalSettings}
          presets={meta.presets}
          onClose={() => setActiveJobId(null)}
          onDownload={handleSingleDownload}
          onSaveOverride={(jobId, override) => {
            api.updateJobOverride(jobId, override).then((s) => {
              setBatch(s);
              flash('Saved per-image settings override.');
            });
          }}
        />
      )}

      {showDuplicates && batch && (
        <SimilarityModal
          duplicates={batch.duplicates}
          jobs={batch.jobs}
          onClose={() => setShowDuplicates(false)}
          onResolve={(groupId, action) => api.resolveDuplicate(groupId, action).then(setBatch)}
        />
      )}
    </div>
  );
}
