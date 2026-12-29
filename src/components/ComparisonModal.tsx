import React, { useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, X, Download } from 'lucide-react';
import type { PresetDefinition, VectorizationSettings, VectorJob } from '../../shared/types.js';
import type { DownloadFormat } from '../download.js';
import { SettingsPanel } from './SettingsPanel.js';

interface Props {
  job: VectorJob;
  globalSettings: VectorizationSettings;
  presets: PresetDefinition[];
  onClose: () => void;
  onSaveOverride: (jobId: string, override: Partial<VectorizationSettings>) => void;
  onDownload: (url: string, filename: string, format: DownloadFormat) => void;
}

export const ComparisonModal: React.FC<Props> = ({ job, globalSettings, presets, onClose, onSaveOverride, onDownload }) => {
  const [split, setSplit] = useState(50);
  const [compareLayout, setCompareLayout] = useState<'split' | 'side'>('side');
  const [viewMode, setViewMode] = useState<'compare' | 'override' | 'preflight'>('compare');
  const [draft, setDraft] = useState<VectorizationSettings>({
    ...globalSettings,
    ...(job.settingsOverride || {}),
    presetId: job.settingsOverride?.presetId ?? job.effectivePresetId ?? globalSettings.presetId,
  });

  const vectorUrl = job.outputs.previewUrl || job.outputs.svgUrl;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{job.originalName}</div>
            <div style={{ fontSize: 11, color: '#94a3b8' }}>
              {job.analysis ? `${job.analysis.width}×${job.analysis.height} · ${job.analysis.format.toUpperCase()} · ${job.analysis.category}` : 'Pending analysis'} · Preset: {job.effectivePresetId || '-'}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button className={`btn btn-sm ${viewMode === 'compare' ? 'btn-primary' : ''}`} onClick={() => setViewMode('compare')}>
              Before / After
            </button>
            <button className={`btn btn-sm ${viewMode === 'preflight' ? 'btn-primary' : ''}`} onClick={() => setViewMode('preflight')}>
              Preflight ({job.preflight?.checks.length || 0})
            </button>
            <button className={`btn btn-sm ${viewMode === 'override' ? 'btn-primary' : ''}`} onClick={() => setViewMode('override')}>
              Per-Image Settings
            </button>
            {job.outputs.epsUrl && (
              <button
                className="btn btn-sm btn-success"
                title="Save EPS to a chosen folder"
                onClick={() => onDownload(job.outputs.epsUrl!, `${job.safeBaseName}.eps`, 'eps')}
              >
                <Download size={13} /> EPS
              </button>
            )}
            {job.outputs.svgUrl && (
              <button
                className="btn btn-sm"
                title="Save SVG to a chosen folder"
                onClick={() => onDownload(job.outputs.svgUrl!, `${job.safeBaseName}.svg`, 'svg')}
              >
                <Download size={13} /> SVG
              </button>
            )}
            <button className="btn btn-sm" onClick={onClose}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {viewMode === 'compare' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field-row">
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className={`btn btn-sm ${compareLayout === 'side' ? 'btn-primary' : ''}`} onClick={() => setCompareLayout('side')}>
                    Side by Side
                  </button>
                  <button className={`btn btn-sm ${compareLayout === 'split' ? 'btn-primary' : ''}`} onClick={() => setCompareLayout('split')}>
                    Overlay Slider
                  </button>
                </div>
                {compareLayout === 'split' && (
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={split}
                    onChange={(e) => setSplit(Number(e.target.value))}
                    style={{ width: 280 }}
                  />
                )}
              </div>

              {compareLayout === 'side' ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="compare-box" style={{ height: 360 }}>
                    <div className="compare-layer">
                      <img src={job.outputs.sourceUrl || job.analysis?.thumbnailDataUrl} alt="Original" />
                    </div>
                    <div className="compare-tag" style={{ left: 10 }}>Original Raster ({job.analysis?.width}×{job.analysis?.height})</div>
                  </div>
                  <div className="compare-box" style={{ height: 360 }}>
                    <div className="compare-layer">
                      {vectorUrl ? (
                        <img src={vectorUrl} alt="Vector EPS Preview" />
                      ) : (
                        <span style={{ color: '#94a3b8' }}>Not yet converted</span>
                      )}
                    </div>
                    <div className="compare-tag" style={{ right: 10, borderColor: '#22c55e', color: '#86efac' }}>
                      {job.outputs.previewUrl ? 'Ghostscript EPS Output' : 'SVG Master'}
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  className="compare-box"
                  style={{ cursor: 'ew-resize' }}
                  onMouseMove={(e) => {
                    if (e.buttons !== 1) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    setSplit(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)));
                  }}
                >
                  <div className="compare-layer">
                    <img src={job.outputs.sourceUrl || job.analysis?.thumbnailDataUrl} alt="Original" />
                  </div>
                  {vectorUrl && (
                    <div className="compare-layer" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
                      <img src={vectorUrl} alt="Vector EPS Preview" />
                    </div>
                  )}
                  <div className="compare-divider" style={{ left: `${split}%` }}>
                    <div
                      style={{
                        position: 'absolute',
                        top: '50%',
                        left: '50%',
                        transform: 'translate(-50%, -50%)',
                        background: '#38bdf8',
                        color: '#06101d',
                        fontWeight: 800,
                        fontSize: 11,
                        padding: '4px 8px',
                        borderRadius: 999,
                        whiteSpace: 'nowrap',
                        boxShadow: '0 2px 10px rgba(0,0,0,0.45)',
                      }}
                    >
                      ◀ ▶
                    </div>
                  </div>
                  <div className="compare-tag" style={{ left: 10 }}>Original Raster</div>
                  <div className="compare-tag" style={{ right: 10 }}>
                    {job.outputs.previewUrl ? 'Ghostscript EPS Preview' : vectorUrl ? 'SVG Master' : 'Not yet converted'}
                  </div>
                </div>
              )}

              {job.metrics && (
                <div className="kpi-strip" style={{ padding: 0, border: 'none', background: 'transparent', gridTemplateColumns: 'repeat(6, 1fr)' }}>
                  <div className="kpi"><div className="kpi-label">Shapes</div><div className="kpi-val">{job.metrics.pathCount}</div></div>
                  <div className="kpi"><div className="kpi-label">Nodes</div><div className="kpi-val">{job.metrics.nodeCount}</div></div>
                  <div className="kpi"><div className="kpi-label">Colors</div><div className="kpi-val">{job.metrics.colorCount}</div></div>
                  <div className="kpi"><div className="kpi-label">EPS Size</div><div className="kpi-val">{(job.metrics.epsSizeBytes / 1024).toFixed(1)}K</div></div>
                  <div className="kpi"><div className="kpi-label">Fidelity</div><div className="kpi-val c-accent">{job.metrics.renderingSimilarityScore !== null ? `${job.metrics.renderingSimilarityScore}%` : '-'}</div></div>
                  <div className="kpi"><div className="kpi-label">Trace Time</div><div className="kpi-val">{(job.metrics.tracingDurationMs / 1000).toFixed(2)}s</div></div>
                </div>
              )}

              {job.error && (
                <div className="alert alert-warn" style={{ margin: 0, borderColor: '#dc2626', color: '#fca5a5', background: 'rgba(239,68,68,0.14)' }}>
                  <span><strong>Error:</strong> {job.error}</span>
                </div>
              )}
              {job.warnings.length > 0 && (
                <div className="alert alert-warn" style={{ margin: 0, flexDirection: 'column', alignItems: 'flex-start' }}>
                  <strong>Warnings / Advisory Notes:</strong>
                  <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                    {job.warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}

          {viewMode === 'preflight' && (
            <div className="check-list">
              {!job.preflight && <div style={{ color: '#94a3b8' }}>No preflight report yet. Run the batch first.</div>}
              {job.preflight?.checks.map((c) => (
                <div className="check-item" key={c.code}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    {c.status === 'pass' ? <CheckCircle2 size={16} color="#4ade80" /> : c.status === 'warn' ? <AlertTriangle size={16} color="#fbbf24" /> : <XCircle size={16} color="#f87171" />}
                    <div>
                      <div style={{ fontWeight: 600 }}>{c.label}</div>
                      <div style={{ fontSize: 11, color: '#94a3b8' }}>{c.detail}</div>
                    </div>
                  </div>
                  <span className={`badge ${c.status === 'pass' ? 'b-ok' : c.status === 'warn' ? 'b-warn' : 'b-fail'}`}>
                    {c.status.toUpperCase()}
                  </span>
                </div>
              ))}
            </div>
          )}

          {viewMode === 'override' && (
            <div style={{ maxWidth: 460 }}>
              <SettingsPanel
                settings={draft}
                presets={presets}
                isOverride
                onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
              />
              <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    onSaveOverride(job.id, draft);
                    onClose();
                  }}
                >
                  Save Per-Image Override
                </button>
                <button className="btn" onClick={onClose}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
