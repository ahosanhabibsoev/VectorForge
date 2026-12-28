import React from 'react';
import { X, AlertTriangle } from 'lucide-react';
import type { DuplicateMatch, VectorJob } from '../../shared/types.js';

interface Props {
  duplicates: DuplicateMatch[];
  jobs: VectorJob[];
  onClose: () => void;
  onResolve: (groupId: string, action: 'keep-both' | 'skip-duplicate' | 'remove-duplicate') => void;
}

export const SimilarityModal: React.FC<Props> = ({ duplicates, jobs, onClose, onResolve }) => {
  const byId = new Map(jobs.map((j) => [j.id, j]));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(780px, 94vw)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
            <AlertTriangle size={16} color="#fbbf24" />
            Duplicate & Similarity Review ({duplicates.length})
          </div>
          <button className="btn btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12, color: '#94a3b8' }}>
            Advisory check using SHA-256 exact hashes and 64-bit perceptual dHash. No files are deleted automatically.
          </div>
          {duplicates.length === 0 && <div style={{ padding: 20, textAlign: 'center', color: '#4ade80' }}>No duplicates or highly similar images detected.</div>}
          {duplicates.map((dup) => {
            const a = byId.get(dup.jobIds[0]);
            const b = byId.get(dup.jobIds[1]);
            return (
              <div key={dup.groupId} className="check-item" style={{ flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className={`badge ${dup.kind === 'exact' ? 'b-fail' : dup.kind === 'identical-visual' ? 'b-warn' : 'b-info'}`}>
                    {dup.kind.toUpperCase()} · {dup.similarityPercent}% Match (dist {dup.hammingDistance})
                  </span>
                  {dup.resolvedAction && <span className="badge b-ok">Resolved: {dup.resolvedAction}</span>}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, width: '100%' }}>
                  {[a, b].map((j, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'center', background: '#111a2c', padding: 8, borderRadius: 7 }}>
                      {j?.analysis?.thumbnailDataUrl && (
                        <img src={j.analysis.thumbnailDataUrl} alt="" style={{ width: 52, height: 52, objectFit: 'contain', borderRadius: 4, background: '#090d14' }} />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{j?.originalName || '(removed)'}</div>
                        <div style={{ fontSize: 11, color: '#94a3b8' }}>{j?.analysis ? `${j.analysis.width}×${j.analysis.height} · ${j.analysis.category}` : '-'}</div>
                      </div>
                    </div>
                  ))}
                </div>
                {!dup.resolvedAction && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="btn btn-sm" onClick={() => onResolve(dup.groupId, 'keep-both')}>Keep Both</button>
                    <button className="btn btn-sm btn-warn" onClick={() => onResolve(dup.groupId, 'skip-duplicate')}>Skip Duplicate</button>
                    <button className="btn btn-sm btn-danger" onClick={() => onResolve(dup.groupId, 'remove-duplicate')}>Remove Duplicate</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
