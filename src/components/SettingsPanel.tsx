import React from 'react';
import type { PresetDefinition, VectorizationSettings } from '../../shared/types.js';

interface Props {
  settings: VectorizationSettings;
  presets: PresetDefinition[];
  onChange: (patch: Partial<VectorizationSettings>) => void;
  onApplyAll?: () => void;
  isOverride?: boolean;
}

export const SettingsPanel: React.FC<Props> = ({ settings, presets, onChange, onApplyAll, isOverride }) => {
  const selectPreset = (presetId: string) => {
    if (presetId === 'auto') {
      onChange({ presetId: 'auto' });
      return;
    }
    const found = presets.find((p) => p.id === presetId);
    if (found) onChange({ ...found.settings, presetId: found.id });
    else onChange({ presetId });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="section-title">{isOverride ? 'Per-Image Override' : 'Smart Vectorization Profile'}</div>

      <div className="field">
        <label>Preset (10 Clean-Room Profiles)</label>
        <select className="select" value={settings.presetId} onChange={(e) => selectPreset(e.target.value)}>
          <option value="auto">✨ Auto Recommend per Image</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              #{p.code} {p.name}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label>Trace Resolution (4K / 8K Ultra Quality)</label>
        <select
          className="select"
          value={settings.traceResolution ?? 'ultra-4k'}
          onChange={(e) => onChange({ traceResolution: e.target.value as VectorizationSettings['traceResolution'] })}
        >
          <option value="ultra-4k">Ultra 4K (up to 3840px · Default)</option>
          <option value="native">Native Full (up to 8K · Max Detail)</option>
          <option value="2560">High 2.5K (2560px)</option>
          <option value="1920">Balanced (1920px)</option>
        </select>
      </div>

      <div className="field">
        <label>Auto-Upscale Low-Res Images</label>
        <select
          className="select"
          value={settings.autoUpscale ?? 'auto'}
          onChange={(e) => onChange({ autoUpscale: e.target.value as VectorizationSettings['autoUpscale'] })}
        >
          <option value="auto">Auto (4× ≤350px / 2× ≤750px)</option>
          <option value="4x">Force 4× Super-Sample</option>
          <option value="2x">Force 2× Super-Sample</option>
          <option value="off">Off (Native pixels)</option>
        </select>
      </div>

      <div className="field">
        <div className="field-row">
          <label>Edge Sharpen (Low-Res Recovery)</label>
          <span style={{ fontSize: 11 }}>{settings.edgeSharpen ?? 30}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={settings.edgeSharpen ?? 30}
          onChange={(e) => onChange({ edgeSharpen: Number(e.target.value) })}
        />
      </div>

      <div className="field-row">
        <label>Line-Art Ink Boost (Pure #000/#FFF)</label>
        <input
          type="checkbox"
          checked={settings.lineArtBoost ?? true}
          onChange={(e) => onChange({ lineArtBoost: e.target.checked })}
        />
      </div>

      <div className="field-row">
        <label>Anti-Aliasing Engine</label>
        <input
          type="checkbox"
          checked={settings.antiAliased}
          onChange={(e) => onChange({ antiAliased: e.target.checked, presetId: 'custom' })}
        />
      </div>

      <div className="field">
        <div className="field-row">
          <label>AA Artifact Rejection</label>
          <span style={{ fontSize: 11 }}>{settings.antiAliasingRejection}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={settings.antiAliasingRejection}
          onChange={(e) => onChange({ antiAliasingRejection: Number(e.target.value), presetId: 'custom' })}
        />
      </div>

      <div className="section-title">Palette & Color</div>

      <div className="field">
        <label>Palette Mode</label>
        <select
          className="select"
          value={settings.paletteMode}
          onChange={(e) => onChange({ paletteMode: e.target.value as VectorizationSettings['paletteMode'] })}
        >
          <option value="auto">Auto (3D Histogram + MDL Penalty)</option>
          <option value="flexible">Flexible Palette</option>
          <option value="fixed">Fixed Color Count</option>
          <option value="unlimited">Unlimited (High Fidelity)</option>
        </select>
      </div>

      <div className="field">
        <div className="field-row">
          <label>Max / Target Colors</label>
          <span style={{ fontSize: 11 }}>{settings.colorCount}</span>
        </div>
        <input
          type="range"
          min={2}
          max={48}
          value={settings.colorCount}
          onChange={(e) => onChange({ colorCount: Number(e.target.value) })}
        />
      </div>

      <div className="field-row">
        <label>Cluster Similar Colors</label>
        <input
          type="checkbox"
          checked={settings.clusterColors}
          onChange={(e) => onChange({ clusterColors: e.target.checked })}
        />
      </div>

      <div className="field">
        <label>Noise Reduction (Bilateral Filter)</label>
        <select
          className="select"
          value={settings.noiseReduction}
          onChange={(e) => onChange({ noiseReduction: Number(e.target.value) })}
        >
          <option value={0}>0 — Off (Sharp Originals)</option>
          <option value={1}>1 — Mild</option>
          <option value={2}>2 — Medium (JPG / Scans)</option>
          <option value={3}>3 — Heavy (Noisy / Photos)</option>
        </select>
      </div>

      <div className="section-title">Contours & Bézier Fitting</div>

      <div className="field-row">
        <label>Detect Sharp Corners</label>
        <input
          type="checkbox"
          checked={settings.detectSharpCorners}
          onChange={(e) => onChange({ detectSharpCorners: e.target.checked })}
        />
      </div>

      <div className="field">
        <div className="field-row">
          <label>Contour Smoothness</label>
          <span style={{ fontSize: 11 }}>{settings.contourSmoothness}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={settings.contourSmoothness}
          onChange={(e) => onChange({ contourSmoothness: Number(e.target.value) })}
        />
      </div>

      <div className="field">
        <div className="field-row">
          <label>Bézier Error Tolerance</label>
          <span style={{ fontSize: 11 }}>{settings.bezierErrorTolerance.toFixed(2)} px</span>
        </div>
        <input
          type="range"
          min={0.15}
          max={3.0}
          step={0.05}
          value={settings.bezierErrorTolerance}
          onChange={(e) => onChange({ bezierErrorTolerance: Number(e.target.value) })}
        />
      </div>

      <div className="field">
        <div className="field-row">
          <label>Node Reduction</label>
          <span style={{ fontSize: 11 }}>{settings.nodeReduction}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={settings.nodeReduction}
          onChange={(e) => onChange({ nodeReduction: Number(e.target.value) })}
        />
      </div>

      <div className="field">
        <div className="field-row">
          <label>Min Speckle Area</label>
          <span style={{ fontSize: 11 }}>{settings.minSpeckleArea} px</span>
        </div>
        <input
          type="range"
          min={0}
          max={80}
          value={settings.minSpeckleArea}
          onChange={(e) => onChange({ minSpeckleArea: Number(e.target.value) })}
        />
      </div>

      <div className="section-title">Transparency & Background</div>

      <div className="field">
        <label>Flatten Alpha Mode</label>
        <select
          className="select"
          value={settings.flattenMode}
          onChange={(e) => onChange({ flattenMode: e.target.value as VectorizationSettings['flattenMode'] })}
        >
          <option value="white">Flatten to White (Adobe Stock safe)</option>
          <option value="transparent">Preserve Transparent Cutout</option>
          <option value="custom">Flatten to Custom Color</option>
        </select>
      </div>

      {settings.flattenMode === 'custom' && (
        <div className="field-row">
          <label>Custom Flatten Color</label>
          <input
            type="color"
            value={settings.flattenCustomColor}
            onChange={(e) => onChange({ flattenCustomColor: e.target.value })}
          />
        </div>
      )}

      <div className="field-row">
        <label>Remove Border Background</label>
        <input
          type="checkbox"
          checked={settings.removeBackground}
          onChange={(e) => onChange({ removeBackground: e.target.checked })}
        />
      </div>

      <div className="section-title">EPS Export & Adobe Stock</div>

      <div className="field">
        <label>Shape Stacking Mode</label>
        <select
          className="select"
          value={settings.stackMode}
          onChange={(e) => onChange({ stackMode: e.target.value as VectorizationSettings['stackMode'] })}
        >
          <option value="cutout">Cutout (Non-overlapping clean layers)</option>
          <option value="stacked">Stacked ("Cake Stack" largest-first)</option>
        </select>
      </div>

      <div className="field">
        <label>Preflight Profile</label>
        <select
          className="select"
          value={settings.epsProfile}
          onChange={(e) => onChange({ epsProfile: e.target.value as VectorizationSettings['epsProfile'] })}
        >
          <option value="adobe-stock-standalone">Adobe Stock Standalone EPS</option>
          <option value="adobe-stock-icon-sheet">Adobe Stock Icon / Sticker Sheet</option>
          <option value="epsf-general">General EPSF-3.0</option>
        </select>
      </div>

      <div className="field">
        <label>EPS Color Space</label>
        <select
          className="select"
          value={settings.epsColorMode}
          onChange={(e) => onChange({ epsColorMode: e.target.value as VectorizationSettings['epsColorMode'] })}
        >
          <option value="rgb">RGB (Recommended for digital/stock)</option>
          <option value="cmyk">CMYK (Print ready)</option>
        </select>
      </div>

      <div className="field">
        <div className="field-row">
          <label>Artboard Scale Multiplier</label>
          <span style={{ fontSize: 11 }}>{settings.artboardScale}×</span>
        </div>
        <input
          type="range"
          min={1}
          max={8}
          step={0.5}
          value={settings.artboardScale}
          onChange={(e) => onChange({ artboardScale: Number(e.target.value) })}
        />
      </div>

      <div className="field-row">
        <label>Group Shapes by Color</label>
        <input
          type="checkbox"
          checked={settings.groupByColor}
          onChange={(e) => onChange({ groupByColor: e.target.checked })}
        />
      </div>

      <div className="field-row">
        <label>Stroke Boundaries (Anti-seam)</label>
        <input
          type="checkbox"
          checked={settings.strokeBoundaries}
          onChange={(e) => onChange({ strokeBoundaries: e.target.checked })}
        />
      </div>

      {onApplyAll && (
        <button className="btn btn-primary" style={{ marginTop: 6, justifyContent: 'center' }} onClick={onApplyAll}>
          Apply Global Settings to All Jobs
        </button>
      )}
    </div>
  );
};
