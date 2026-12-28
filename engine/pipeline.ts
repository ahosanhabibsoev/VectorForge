import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  JobState,
  VectorDocument,
  VectorizationSettings,
  VectorJob,
} from '../shared/types.js';
import { countDocumentStats, exportToEps, exportToSvg } from './exporters.js';
import { analyzeImage } from './imageAnalyzer.js';
import type { BatchDirectories } from './outputManager.js';
import { writeFileAtomic } from './outputManager.js';
import { computeRenderingSimilarity, runEpsPreflight } from './preflight.js';
import { resolveEffectiveSettings } from './presets.js';
import { vectorizeImage } from './vectorizer.js';

export interface PipelineCallbacks {
  onStateChange: (state: JobState, progress: number, stage: string) => void;
  shouldPauseOrCancel: () => 'continue' | 'pause' | 'cancel';
  waitIfPaused: () => Promise<'continue' | 'cancel'>;
}

export async function runSingleJobPipeline(
  job: VectorJob,
  globalSettings: VectorizationSettings,
  dirs: BatchDirectories,
  cb: PipelineCallbacks,
): Promise<{ doc: VectorDocument }> {
  const t0 = Date.now();
  const logLines: string[] = [`[${new Date().toISOString()}] Starting job ${job.id} (${job.originalName})`];

  const gate = async (): Promise<void> => {
    const flag = cb.shouldPauseOrCancel();
    if (flag === 'cancel') throw new CancelledJobError();
    if (flag === 'pause') {
      const res = await cb.waitIfPaused();
      if (res === 'cancel') throw new CancelledJobError();
    }
  };

  try {
    // STEP 2–4: Analyze, Classify & Recommend
    await gate();
    if (!job.analysis) {
      cb.onStateChange('Analyzing', 10, 'Analyzing image quality, edges, and category...');
      job.analysis = await analyzeImage(job.originalPath);
      logLines.push(
        `Analyzed: ${job.analysis.width}x${job.analysis.height} ${job.analysis.format}, category=${job.analysis.category}, AA=${job.analysis.detectedAntiAliased}, noise=${job.analysis.noiseScore}`,
      );
    }

    const warnings: string[] = [];
    if (job.analysis.recommendedWarning) warnings.push(job.analysis.recommendedWarning);
    if (Math.max(job.analysis.width, job.analysis.height) < 128) {
      warnings.push(`Very low resolution (${job.analysis.width}x${job.analysis.height}px); output may lose fine details.`);
    }
    if (job.analysis.noiseScore > 48) {
      warnings.push(`High image noise detected (score ${job.analysis.noiseScore}); smoothing applied.`);
    }

    // Resolve effective settings: per-image override > recommended preset > global defaults
    const effectivePresetId =
      job.settingsOverride?.presetId ??
      (globalSettings.presetId === 'auto' ? job.analysis.recommendedPresetId : globalSettings.presetId);
    const effectiveSettings = resolveEffectiveSettings(globalSettings, {
      ...job.settingsOverride,
      presetId: effectivePresetId === 'auto' ? job.analysis.recommendedPresetId : effectivePresetId,
    });
    job.effectivePresetId = effectiveSettings.presetId;

    // STEP 5–7: Preprocess, Trace, Optimize
    await gate();
    cb.onStateChange('Preprocessing', 22, 'Preprocessing, flattening & denoising...');
    const traceStart = Date.now();
    const doc = await vectorizeImage(job.originalPath, effectiveSettings, (stage, prog) => {
      if (stage === 'Tracing') cb.onStateChange('Tracing', prog, 'Segmenting & tracing shared contours...');
      else if (stage === 'Optimizing') cb.onStateChange('Optimizing', prog, 'Fitting cubic Bézier curves & optimizing nodes...');
    });
    const tracingDurationMs = Date.now() - traceStart;
    logLines.push(
      `Vectorized in ${tracingDurationMs}ms: shapes=${doc.shapes.length}, colors=${doc.palette.length}, specklesRemoved=${doc.specklesRemoved}`,
    );

    if (doc.shapes.length === 0) {
      throw new Error('Vectorization produced zero valid shapes (image may be fully transparent or blank).');
    }

    job.stockStatus = 'vectorized';

    // STEP 8: Save SVG master
    await gate();
    cb.onStateChange('SVG Generating', 78, 'Writing editable SVG master...');
    const svgContent = exportToSvg(doc, effectiveSettings, job.safeBaseName);
    const svgPath = path.join(dirs.svgDir, `${job.safeBaseName}.svg`);
    await writeFileAtomic(svgPath, svgContent);
    job.outputs.svgPath = svgPath;
    job.outputs.svgUrl = `/api/batches/${job.batchId}/files/SVG_Master/${encodeURIComponent(path.basename(svgPath))}`;

    // STEP 9: Export pure-vector EPS
    await gate();
    cb.onStateChange('EPS Exporting', 86, 'Exporting pure-vector EPSF-3.0...');
    const epsContent = exportToEps(doc, effectiveSettings, job.safeBaseName);
    const epsPath = path.join(dirs.epsDir, `${job.safeBaseName}.eps`);
    await writeFileAtomic(epsPath, epsContent);
    job.outputs.epsPath = epsPath;
    job.outputs.epsUrl = `/api/batches/${job.batchId}/files/EPS/${encodeURIComponent(path.basename(epsPath))}`;
    job.stockStatus = 'exported';

    // STEP 10: Adobe Stock / Ghostscript Preflight
    await gate();
    cb.onStateChange('Validating', 93, 'Running Ghostscript EPS preflight & quality checks...');
    const stats = countDocumentStats(doc);
    const previewPath = path.join(dirs.previewsDir, `${job.safeBaseName}_preview.png`);
    const preflight = await runEpsPreflight({
      epsPath,
      previewPngPath: previewPath,
      profile: effectiveSettings.epsProfile,
      pathCount: stats.pathCount,
      nodeCount: stats.nodeCount,
      isPhotoWarning: job.analysis.recommendedWarning,
    });

    if (preflight.renderedPreviewPath) {
      job.outputs.previewPath = preflight.renderedPreviewPath;
      job.outputs.previewUrl = `/api/batches/${job.batchId}/files/Previews/${encodeURIComponent(path.basename(previewPath))}`;
    }

    const sim = preflight.renderedPreviewPath
      ? await computeRenderingSimilarity(job.originalPath, preflight.renderedPreviewPath)
      : null;

    if (sim && sim.similarityScore < 75) {
      warnings.push(`Lower visual fidelity (${sim.similarityScore}% match). Consider higher detail or more colors.`);
    }

    const preflightJsonPath = path.join(dirs.preflightDir, `${job.safeBaseName}_preflight.json`);
    await writeFileAtomic(preflightJsonPath, JSON.stringify(preflight, null, 2));
    job.outputs.preflightJsonPath = preflightJsonPath;
    job.preflight = preflight;

    for (const w of preflight.warnings) {
      if (!warnings.includes(w)) warnings.push(w);
    }

    job.metrics = {
      pathCount: stats.pathCount,
      subpathCount: stats.subpathCount,
      nodeCount: stats.nodeCount,
      curveSegmentCount: stats.curveSegmentCount,
      lineSegmentCount: stats.lineSegmentCount,
      colorCount: doc.palette.length,
      speckleCountRemoved: doc.specklesRemoved,
      svgSizeBytes: Buffer.byteLength(svgContent, 'utf8'),
      epsSizeBytes: preflight.fileSizeBytes,
      edgeQualityScore: Math.max(0, Math.min(100, Math.round(92 - Math.max(0, job.analysis.noiseScore - 20) * 0.6))),
      paletteQualityScore: Math.max(0, Math.min(100, Math.round(doc.palette.length >= 2 ? 94 - (doc.palette.length > 32 ? 12 : 0) : 70))),
      renderingSimilarityScore: sim?.similarityScore ?? null,
      rmse: sim?.rmse ?? null,
      tracingDurationMs,
    };

    job.warnings = warnings;
    const totalMs = Date.now() - t0;
    job.durationMs = totalMs;

    if (!preflight.passed) {
      job.error = preflight.errors.join(' | ');
      job.stockStatus = 'failed';
      cb.onStateChange('Failed', 100, 'EPS preflight failed');
    } else if (warnings.length > 0 || preflight.hasWarnings) {
      job.stockStatus = 'needs-review';
      cb.onStateChange('Completed with Warnings', 100, 'Completed with review warnings');
    } else {
      job.stockStatus = 'passed-preflight';
      cb.onStateChange('Completed', 100, 'Passed technical preflight');
    }

    logLines.push(`Finished in ${totalMs}ms: state=${job.state}, stockStatus=${job.stockStatus}, similarity=${sim?.similarityScore ?? 'n/a'}%`);
    const logPath = path.join(dirs.logsDir, `${job.safeBaseName}.log`);
    await fs.writeFile(logPath, logLines.join('\n') + '\n');
    job.outputs.logPath = logPath;

    return { doc };
  } catch (err) {
    if (err instanceof CancelledJobError) {
      logLines.push(`[CANCELLED] Job cancelled safely at stage boundary.`);
      const logPath = path.join(dirs.logsDir, `${job.safeBaseName}.log`);
      await fs.writeFile(logPath, logLines.join('\n') + '\n').catch(() => {});
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    logLines.push(`[ERROR] ${msg}`);
    const logPath = path.join(dirs.logsDir, `${job.safeBaseName}.log`);
    await fs.writeFile(logPath, logLines.join('\n') + '\n').catch(() => {});
    job.outputs.logPath = logPath;
    throw err;
  }
}

export class CancelledJobError extends Error {
  constructor() {
    super('Job cancelled');
    this.name = 'CancelledJobError';
  }
}
