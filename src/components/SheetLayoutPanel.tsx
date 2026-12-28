import React from 'react';
import type { SheetLayoutSettings } from '../../shared/types.js';

interface Props {
  sheet: SheetLayoutSettings;
  onChange: (patch: Partial<SheetLayoutSettings>) => void;
  onRegenerate: () => void;
  canRegenerate: boolean;
}

export const SheetLayoutPanel: React.FC<Props> = ({ sheet, onChange, onRegenerate, canRegenerate }) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="section-title">Mode B — Combined Vector Sheet</div>
      <div style={{ fontSize: 11, color: '#94a3b8' }}>
        Vectorizes each asset independently, preserves editable object groups, and arranges them on one pure-vector artboard.
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div className="field">
          <label>Columns (0=auto)</label>
          <input
            className="input"
            type="number"
            min={0}
            value={sheet.columns}
            onChange={(e) => onChange({ columns: Number(e.target.value) })}
          />
        </div>
        <div className="field">
          <label>Rows (0=auto)</label>
          <input
            className="input"
            type="number"
            min={0}
            value={sheet.rows}
            onChange={(e) => onChange({ rows: Number(e.target.value) })}
          />
        </div>
        <div className="field">
          <label>H-Spacing (pt)</label>
          <input
            className="input"
            type="number"
            min={0}
            value={sheet.horizontalSpacing}
            onChange={(e) => onChange({ horizontalSpacing: Number(e.target.value) })}
          />
        </div>
        <div className="field">
          <label>V-Spacing (pt)</label>
          <input
            className="input"
            type="number"
            min={0}
            value={sheet.verticalSpacing}
            onChange={(e) => onChange({ verticalSpacing: Number(e.target.value) })}
          />
        </div>
        <div className="field">
          <label>Margin Top/Bot</label>
          <input
            className="input"
            type="number"
            min={0}
            value={sheet.marginTop}
            onChange={(e) => onChange({ marginTop: Number(e.target.value), marginBottom: Number(e.target.value) })}
          />
        </div>
        <div className="field">
          <label>Margin L/R</label>
          <input
            className="input"
            type="number"
            min={0}
            value={sheet.marginLeft}
            onChange={(e) => onChange({ marginLeft: Number(e.target.value), marginRight: Number(e.target.value) })}
          />
        </div>
        <div className="field">
          <label>Artboard W (0=auto)</label>
          <input
            className="input"
            type="number"
            min={0}
            value={sheet.artboardWidth}
            onChange={(e) => onChange({ artboardWidth: Number(e.target.value) })}
          />
        </div>
        <div className="field">
          <label>Artboard H (0=auto)</label>
          <input
            className="input"
            type="number"
            min={0}
            value={sheet.artboardHeight}
            onChange={(e) => onChange({ artboardHeight: Number(e.target.value) })}
          />
        </div>
      </div>

      <div className="field">
        <label>Alignment</label>
        <select
          className="select"
          value={sheet.alignment}
          onChange={(e) => onChange({ alignment: e.target.value as SheetLayoutSettings['alignment'] })}
        >
          <option value="center">Center in Cell</option>
          <option value="top-left">Top-Left</option>
          <option value="bottom-center">Bottom Center</option>
        </select>
      </div>

      <div className="field">
        <label>Arrangement Order</label>
        <select
          className="select"
          value={sheet.order}
          onChange={(e) => onChange({ order: e.target.value as SheetLayoutSettings['order'] })}
        >
          <option value="filename">Filename (A–Z)</option>
          <option value="upload">Upload Order</option>
          <option value="category">Image Category</option>
          <option value="size">Largest First</option>
        </select>
      </div>

      <div className="field">
        <div className="field-row">
          <label>Object Scale</label>
          <span style={{ fontSize: 11 }}>{sheet.objectScale.toFixed(2)}×</span>
        </div>
        <input
          type="range"
          min={0.25}
          max={2.5}
          step={0.05}
          value={sheet.objectScale}
          onChange={(e) => onChange({ objectScale: Number(e.target.value) })}
        />
      </div>

      <div className="field-row">
        <label>Fit Objects to Cell</label>
        <input
          type="checkbox"
          checked={sheet.fitToCell}
          onChange={(e) => onChange({ fitToCell: e.target.checked })}
        />
      </div>

      <div className="field-row">
        <label>Export Individual EPSs too</label>
        <input
          type="checkbox"
          checked={sheet.exportIndividualEps}
          onChange={(e) => onChange({ exportIndividualEps: e.target.checked })}
        />
      </div>

      <button className="btn btn-primary" disabled={!canRegenerate} onClick={onRegenerate} style={{ justifyContent: 'center' }}>
        Rebuild Combined Vector Sheet
      </button>
    </div>
  );
};
