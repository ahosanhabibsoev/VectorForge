import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BatchMode,
  BatchSummary,
  ConcurrencyMode,
  DuplicateMatch,
  JobState,
  SheetLayoutSettings,
  VectorDocument,
  VectorizationSettings,
  VectorJob,
} from '../shared/types.js';
import { buildCombinedVectorSheet } from './exporters.js';
import { analyzeImage, detectDuplicatesAndSimilarity, sanitizeBaseName } from './imageAnalyzer.js';
import type { BatchDirectories } from './outputManager.js';
import {
  createBatchDirectories,
  createBatchFormatZip,
  createBatchZipBackup,
  makeBatchId,
  writeBatchSummaryFiles,
  writeFileAtomic,
} from './outputManager.js';
import { CancelledJobError, runSingleJobPipeline } from './pipeline.js';
import { runEpsPreflight } from './preflight.js';
import { DEFAULT_GLOBAL_SETTINGS, DEFAULT_SHEET_SETTINGS } from './presets.js';

export class BatchQueueManager extends EventEmitter {
  public batchId: string;
  public mode: BatchMode = 'separate';
  public status: BatchSummary['status'] = 'idle';
  public baseOutputDir: string;
  public dirs: BatchDirectories | null = null;
  public globalSettings: VectorizationSettings = { ...DEFAULT_GLOBAL_SETTINGS };
  public sheetSettings: SheetLayoutSettings = { ...DEFAULT_SHEET_SETTINGS };
  public concurrency: ConcurrencyMode = 1;
  public jobs: VectorJob[] = [];
  public duplicates: DuplicateMatch[] = [];
  public startTime: string | null = null;
  public completionTime: string | null = null;
  public memoryWarning?: string;
  public combinedSheetEpsPath?: string;
  public combinedSheetSvgPath?: string;
  public combinedSheetPreviewPath?: string;
  public combinedSheetPreflight?: BatchSummary['combinedSheetPreflight'];
  public summaryHtmlPath?: string;
  public summaryJsonPath?: string;
  public zipBackupPath?: string;

  private isPaused = false;
  private isCancellingAll = false;
  private cancelledJobIds = new Set<string>();
  private pauseWaiters: Array<(res: 'continue' | 'cancel') => void> = [];
  private activeCount = 0;
  private vectorDocs = new Map<string, VectorDocument>();
  private stateFilePath: string;
  private runningPromise: Promise<void> | null = null;

  constructor(baseOutputDir: string) {
    super();
    this.baseOutputDir = baseOutputDir;
    this.batchId = makeBatchId();
    this.stateFilePath = path.join(baseOutputDir, '.active_batch_state.json');
  }

  public getEffectiveWorkers(): number {
    const cpu = Math.max(1, os.cpus().length);
    const freeMb = os.freemem() / (1024 * 1024);
    if (freeMb < 450) return 1;
    if (this.concurrency === 'auto') {
      if (freeMb > 4096 && cpu >= 8) return 4;
      if (freeMb > 2048 && cpu >= 4) return 2;
      return 1;
    }
    return Math.max(1, Math.min(4, this.concurrency));
  }

  private getMemoryUsageMb(): number {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
  }

  private uniqueSafeBaseName(originalName: string): string {
    const base = sanitizeBaseName(originalName);
    const existing = new Set(this.jobs.map((j) => j.safeBaseName.toLowerCase()));
    if (!existing.has(base.toLowerCase())) return base;
    let i = 2;
    while (existing.has(`${base}_${i}`.toLowerCase())) i++;
    return `${base}_${i}`;
  }

  public async newBatch(mode?: BatchMode): Promise<void> {
    if (this.status === 'running') {
      throw new Error('Cannot reset while a batch is actively running.');
    }
    this.batchId = makeBatchId();
    if (mode) this.mode = mode;
    this.status = 'idle';
    this.dirs = null;
    this.jobs = [];
    this.duplicates = [];
    this.vectorDocs.clear();
    this.startTime = null;
    this.completionTime = null;
    this.memoryWarning = undefined;
    this.combinedSheetEpsPath = undefined;
    this.combinedSheetSvgPath = undefined;
    this.combinedSheetPreviewPath = undefined;
    this.combinedSheetPreflight = undefined;
    this.summaryHtmlPath = undefined;
    this.summaryJsonPath = undefined;
    this.zipBackupPath = undefined;
    this.isPaused = false;
    this.isCancellingAll = false;
    this.cancelledJobIds.clear();
    await this.persistState();
    this.emitUpdate();
  }

  public async addFiles(filePaths: Array<{ path: string; originalName: string }>): Promise<VectorJob[]> {
    const added: VectorJob[] = [];
    for (const item of filePaths) {
      const id = `job_${crypto.randomBytes(4).toString('hex')}`;
      const safeBaseName = this.uniqueSafeBaseName(item.originalName);
      const job: VectorJob = {
        id,
        batchId: this.batchId,
        orderIndex: this.jobs.length,
        originalPath: item.path,
        originalName: item.originalName,
        safeBaseName,
        state: 'Imported',
        progress: 0,
        currentStage: 'Imported — awaiting analysis',
        createdAt: new Date().toISOString(),
        outputs: {
          sourceUrl: `/api/jobs/${id}/source`,
        },
        warnings: [],
        attempts: 0,
        stockStatus: 'pending',
      };
      this.jobs.push(job);
      added.push(job);
    }

    // Analyze newly imported files; keep failures visible as Failed jobs
    for (const job of added) {
      try {
        job.state = 'Analyzing';
        job.currentStage = 'Analyzing image...';
        this.emitUpdate();
        job.analysis = await analyzeImage(job.originalPath);
        job.effectivePresetId =
          job.settingsOverride?.presetId ??
          (this.globalSettings.presetId === 'auto' ? job.analysis.recommendedPresetId : this.globalSettings.presetId);
        job.state = 'Ready';
        job.progress = 5;
        job.currentStage = `Ready (${job.analysis.category})`;
        if (job.analysis.recommendedWarning) {
          job.warnings.push(job.analysis.recommendedWarning);
        }
      } catch (err) {
        job.state = 'Failed';
        job.stockStatus = 'failed';
        job.error = err instanceof Error ? err.message : String(err);
        job.errorDetails = err instanceof Error ? err.stack : undefined;
        job.currentStage = 'Import/Analysis failed';
      }
      this.emitUpdate();
    }

    this.duplicates = detectDuplicatesAndSimilarity(this.jobs);
    await this.persistState();
    this.emitUpdate();
    return added;
  }

  public removeJob(jobId: string): boolean {
    const idx = this.jobs.findIndex((j) => j.id === jobId);
    if (idx < 0) return false;
    this.jobs.splice(idx, 1);
    this.vectorDocs.delete(jobId);
    this.jobs.forEach((j, i) => (j.orderIndex = i));
    this.duplicates = detectDuplicatesAndSimilarity(this.jobs);
    this.persistState().catch(() => {});
    this.emitUpdate();
    return true;
  }

  public skipJobs(jobIds: string[]): void {
    const set = new Set(jobIds);
    for (const j of this.jobs) {
      if (set.has(j.id) && (j.state === 'Ready' || j.state === 'Imported' || j.state === 'Waiting')) {
        j.state = 'Skipped';
        j.stockStatus = 'skipped';
        j.currentStage = 'Skipped by user';
      }
    }
    this.persistState().catch(() => {});
    this.emitUpdate();
  }

  public reorderJobs(orderedIds: string[]): void {
    const map = new Map(this.jobs.map((j) => [j.id, j]));
    const next: VectorJob[] = [];
    for (const id of orderedIds) {
      const j = map.get(id);
      if (j) {
        next.push(j);
        map.delete(id);
      }
    }
    for (const j of map.values()) next.push(j);
    next.forEach((j, i) => (j.orderIndex = i));
    this.jobs = next;
    this.persistState().catch(() => {});
    this.emitUpdate();
  }

  public updateJobOverride(jobId: string, override: Partial<VectorizationSettings> | undefined): VectorJob | null {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return null;
    job.settingsOverride = override && Object.keys(override).length > 0 ? { ...job.settingsOverride, ...override } : undefined;
    if (job.settingsOverride?.presetId) {
      job.effectivePresetId = job.settingsOverride.presetId;
    }
    this.persistState().catch(() => {});
    this.emitUpdate();
    return job;
  }

  public applyGlobalSettings(settings: Partial<VectorizationSettings>, resetOverrides = false): void {
    this.globalSettings = { ...this.globalSettings, ...settings };
    if (resetOverrides) {
      for (const j of this.jobs) {
        j.settingsOverride = undefined;
        j.effectivePresetId =
          this.globalSettings.presetId === 'auto' && j.analysis
            ? j.analysis.recommendedPresetId
            : this.globalSettings.presetId;
      }
    }
    this.persistState().catch(() => {});
    this.emitUpdate();
  }

  public resolveDuplicate(groupId: string, action: 'keep-both' | 'skip-duplicate' | 'remove-duplicate'): void {
    const dup = this.duplicates.find((d) => d.groupId === groupId);
    if (!dup) return;
    if (action === 'keep-both') {
      dup.resolvedAction = 'keep-both';
    } else if (action === 'skip-duplicate') {
      const toSkip = dup.jobIds.slice(1);
      this.skipJobs(toSkip);
      dup.resolvedAction = 'skip-duplicate';
    } else if (action === 'remove-duplicate') {
      for (const id of dup.jobIds.slice(1)) this.removeJob(id);
      dup.resolvedAction = 'removed';
    }
    this.emitUpdate();
  }

  public async startBatch(retryFailedOnly = false): Promise<void> {
    if (this.status === 'running' && this.runningPromise) return;
    if (!this.dirs) {
      this.dirs = await createBatchDirectories(this.baseOutputDir, this.batchId);
    }

    this.isPaused = false;
    this.isCancellingAll = false;
    this.cancelledJobIds.clear();
    if (!this.startTime) this.startTime = new Date().toISOString();
    this.completionTime = null;

    for (const j of this.jobs) {
      if (retryFailedOnly) {
        if (j.state === 'Failed' || j.state === 'Cancelled') {
          j.state = 'Waiting';
          j.progress = 0;
          j.error = undefined;
          j.errorDetails = undefined;
          j.currentStage = 'Queued for retry';
        }
      } else if (j.state === 'Ready' || j.state === 'Imported') {
        j.state = 'Waiting';
        j.progress = 0;
        j.currentStage = 'Waiting in queue';
      }
    }

    this.status = 'running';
    await this.persistState();
    this.emitUpdate();

    this.runningPromise = this.runQueueLoop().finally(() => {
      this.runningPromise = null;
    });
    await this.runningPromise;
  }

  public pause(): void {
    if (this.status !== 'running') return;
    this.isPaused = true;
    this.status = 'paused';
    this.emitUpdate();
  }

  public resume(): void {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.status = 'running';
    const waiters = this.pauseWaiters.splice(0);
    for (const w of waiters) w('continue');
    this.emitUpdate();
  }

  public cancelJobs(jobIds: string[]): void {
    for (const id of jobIds) {
      this.cancelledJobIds.add(id);
      const j = this.jobs.find((x) => x.id === id);
      if (j && (j.state === 'Waiting' || j.state === 'Ready' || j.state === 'Imported')) {
        j.state = 'Cancelled';
        j.currentStage = 'Cancelled';
      }
    }
    this.emitUpdate();
  }

  public cancelPending(): void {
    this.isCancellingAll = true;
    for (const j of this.jobs) {
      if (j.state === 'Waiting' || j.state === 'Ready' || j.state === 'Imported') {
        j.state = 'Cancelled';
        j.currentStage = 'Cancelled by user';
      }
    }
    const waiters = this.pauseWaiters.splice(0);
    for (const w of waiters) w('cancel');
    this.isPaused = false;
    this.emitUpdate();
  }

  public clearCompleted(): void {
    this.jobs = this.jobs.filter((j) => j.state !== 'Completed' && j.state !== 'Completed with Warnings');
    this.jobs.forEach((j, i) => (j.orderIndex = i));
    this.persistState().catch(() => {});
    this.emitUpdate();
  }

  private waitIfPaused(): Promise<'continue' | 'cancel'> {
    if (!this.isPaused) return Promise.resolve(this.isCancellingAll ? 'cancel' : 'continue');
    return new Promise((resolve) => {
      this.pauseWaiters.push(resolve);
    });
  }

  private async runQueueLoop(): Promise<void> {
    const dirs = this.dirs!;
    const workers = this.getEffectiveWorkers();

    const workerFn = async () => {
      while (true) {
        if (this.isCancellingAll) return;
        if (this.isPaused) {
          const res = await this.waitIfPaused();
          if (res === 'cancel') return;
        }

        // Wait for active jobs when free memory is critically low
        const freeMb = os.freemem() / (1024 * 1024);
        if (freeMb < 350 && this.activeCount > 0) {
          this.memoryWarning = `Low system memory (${Math.round(freeMb)} MB free). Waiting for active jobs to finish...`;
          this.emitUpdate();
          await new Promise((r) => setTimeout(r, 800));
          continue;
        } else if (freeMb >= 450 && this.memoryWarning) {
          this.memoryWarning = undefined;
        }

        const nextJob = this.jobs.find((j) => j.state === 'Waiting' && !this.cancelledJobIds.has(j.id));
        if (!nextJob) return;

        this.activeCount++;
        nextJob.attempts++;
        nextJob.startedAt = new Date().toISOString();
        nextJob.state = 'Preprocessing';
        nextJob.progress = 15;
        nextJob.currentStage = 'Starting pipeline...';
        this.emitUpdate();

        try {
          const { doc } = await runSingleJobPipeline(nextJob, this.globalSettings, dirs, {
            onStateChange: (state: JobState, progress: number, stage: string) => {
              nextJob.state = state;
              nextJob.progress = progress;
              nextJob.currentStage = stage;
              this.emitUpdate();
            },
            shouldPauseOrCancel: () => {
              if (this.isCancellingAll || this.cancelledJobIds.has(nextJob.id)) return 'cancel';
              if (this.isPaused) return 'pause';
              return 'continue';
            },
            waitIfPaused: () => this.waitIfPaused(),
          });
          this.vectorDocs.set(nextJob.id, doc);
          nextJob.finishedAt = new Date().toISOString();
        } catch (err) {
          if (err instanceof CancelledJobError) {
            nextJob.state = 'Cancelled';
            nextJob.currentStage = 'Cancelled safely';
          } else {
            nextJob.state = 'Failed';
            nextJob.stockStatus = 'failed';
            nextJob.error = err instanceof Error ? err.message : String(err);
            nextJob.errorDetails = err instanceof Error ? err.stack : undefined;
            nextJob.currentStage = 'Failed — isolated so batch continues';
          }
          nextJob.finishedAt = new Date().toISOString();
        } finally {
          this.activeCount--;
          await this.persistState();
          this.emitUpdate();
        }
      }
    };

    await Promise.all(Array.from({ length: workers }, () => workerFn()));

    if (this.mode === 'sheet' && !this.isCancellingAll) {
      await this.generateCombinedSheet();
    }

    const failed = this.jobs.filter((j) => j.state === 'Failed').length;
    const warned = this.jobs.filter((j) => j.state === 'Completed with Warnings').length;
    this.completionTime = new Date().toISOString();
    if (this.isCancellingAll) this.status = 'cancelled';
    else if (failed > 0 || warned > 0) this.status = 'completed-with-warnings';
    else this.status = 'completed';

    const { jsonPath, htmlPath } = await writeBatchSummaryFiles(this.getSummary(), dirs);
    this.summaryJsonPath = jsonPath;
    this.summaryHtmlPath = htmlPath;
    await this.persistState();
    this.emitUpdate();
  }

  public async generateCombinedSheet(): Promise<void> {
    if (!this.dirs) {
      this.dirs = await createBatchDirectories(this.baseOutputDir, this.batchId);
    }
    const items = this.jobs
      .filter((j) => (j.state === 'Completed' || j.state === 'Completed with Warnings') && this.vectorDocs.has(j.id))
      .map((j) => ({
        id: j.id,
        label: j.safeBaseName,
        doc: this.vectorDocs.get(j.id)!,
        category: j.analysis?.category,
      }));
    if (items.length === 0) return;

    const sheet = buildCombinedVectorSheet(items, this.sheetSettings, this.globalSettings);
    const svgPath = path.join(this.dirs.svgDir, `${this.batchId}_COMBINED_SHEET.svg`);
    const epsPath = path.join(this.dirs.epsDir, `${this.batchId}_COMBINED_SHEET.eps`);
    const previewPath = path.join(this.dirs.previewsDir, `${this.batchId}_COMBINED_SHEET_preview.png`);

    await writeFileAtomic(svgPath, sheet.svg);
    await writeFileAtomic(epsPath, sheet.eps);

    let nodeCount = 0;
    for (const s of sheet.doc.shapes) {
      for (const sp of s.subpaths) nodeCount += 1 + sp.segments.reduce((a, g) => a + (g.type === 'C' ? 3 : 1), 0);
    }

    const preflight = await runEpsPreflight({
      epsPath,
      previewPngPath: previewPath,
      profile: 'adobe-stock-icon-sheet',
      pathCount: sheet.doc.shapes.length,
      nodeCount,
    });

    this.combinedSheetSvgPath = svgPath;
    this.combinedSheetEpsPath = epsPath;
    this.combinedSheetPreviewPath = preflight.renderedPreviewPath ?? undefined;
    this.combinedSheetPreflight = preflight;
    this.emitUpdate();
  }

  public async createZipBackup(): Promise<string> {
    if (!this.dirs) throw new Error('No batch output directory exists yet.');
    const zipPath = await createBatchZipBackup(this.dirs, this.batchId);
    this.zipBackupPath = zipPath;
    this.emitUpdate();
    return zipPath;
  }

  public async createFormatZip(format: 'eps' | 'svg', jobIds?: string[]): Promise<{ zipPath: string; fileCount: number }> {
    const dirs = this.dirs ?? (await createBatchDirectories(this.baseOutputDir, this.batchId));
    this.dirs = dirs;
    const filterSet = jobIds && jobIds.length > 0 ? new Set(jobIds) : null;
    const files: Array<{ filePath: string; entryName: string }> = [];

    for (const job of this.jobs) {
      if (filterSet && !filterSet.has(job.id)) continue;
      const targetPath = format === 'eps' ? job.outputs.epsPath : job.outputs.svgPath;
      if (targetPath && existsSync(targetPath)) {
        files.push({ filePath: targetPath, entryName: path.basename(targetPath) });
      }
    }

    const zipPath = await createBatchFormatZip(dirs, this.batchId, format, files);
    return { zipPath, fileCount: files.length };
  }

  public getSummary(): BatchSummary {
    const waitingCount = this.jobs.filter((j) => j.state === 'Waiting' || j.state === 'Ready' || j.state === 'Imported').length;
    const processingStates: JobState[] = ['Analyzing', 'Preprocessing', 'Tracing', 'Optimizing', 'SVG Generating', 'EPS Exporting', 'Validating'];
    const processingCount = this.jobs.filter((j) => processingStates.includes(j.state)).length;
    const completedCount = this.jobs.filter((j) => j.state === 'Completed').length;
    const warningCount = this.jobs.filter((j) => j.state === 'Completed with Warnings').length;
    const failedCount = this.jobs.filter((j) => j.state === 'Failed').length;
    const skippedCount = this.jobs.filter((j) => j.state === 'Skipped').length;
    const cancelledCount = this.jobs.filter((j) => j.state === 'Cancelled').length;

    const vectorizedCount = this.jobs.filter((j) => ['vectorized', 'exported', 'passed-preflight', 'needs-review'].includes(j.stockStatus)).length;
    const exportedCount = this.jobs.filter((j) => ['exported', 'passed-preflight', 'needs-review'].includes(j.stockStatus)).length;
    const passedPreflightCount = this.jobs.filter((j) => j.stockStatus === 'passed-preflight').length;
    const needsManualReviewCount = this.jobs.filter((j) => j.stockStatus === 'needs-review').length;

    const durations = this.jobs.map((j) => j.durationMs ?? 0).filter((d) => d > 0);
    const totalDurationMs = durations.reduce((a, b) => a + b, 0);
    const averageDurationMs = durations.length > 0 ? totalDurationMs / durations.length : 0;

    return {
      batchId: this.batchId,
      mode: this.mode,
      status: this.status,
      startTime: this.startTime,
      completionTime: this.completionTime,
      outputDir: this.dirs?.root ?? path.join(this.baseOutputDir, this.batchId),
      totalImported: this.jobs.length,
      waitingCount,
      processingCount,
      completedCount,
      warningCount,
      failedCount,
      skippedCount,
      cancelledCount,
      vectorizedCount,
      exportedCount,
      passedPreflightCount,
      needsManualReviewCount,
      totalDurationMs,
      averageDurationMs,
      combinedSheetEpsPath: this.combinedSheetEpsPath,
      combinedSheetSvgPath: this.combinedSheetSvgPath,
      combinedSheetPreviewPath: this.combinedSheetPreviewPath,
      combinedSheetPreflight: this.combinedSheetPreflight,
      summaryHtmlPath: this.summaryHtmlPath,
      summaryJsonPath: this.summaryJsonPath,
      zipBackupPath: this.zipBackupPath,
      memoryUsageMb: this.getMemoryUsageMb(),
      memoryWarning: this.memoryWarning,
      concurrency: this.concurrency,
      effectiveWorkers: this.getEffectiveWorkers(),
      duplicates: this.duplicates,
      jobs: this.jobs,
      globalSettings: this.globalSettings,
      sheetSettings: this.sheetSettings,
    };
  }

  public async persistState(): Promise<void> {
    await fs.mkdir(this.baseOutputDir, { recursive: true });
    const snapshot = {
      batchId: this.batchId,
      mode: this.mode,
      status: this.status,
      startTime: this.startTime,
      completionTime: this.completionTime,
      concurrency: this.concurrency,
      globalSettings: this.globalSettings,
      sheetSettings: this.sheetSettings,
      jobs: this.jobs.map((j) => ({
        ...j,
        analysis: j.analysis ? { ...j.analysis, thumbnailDataUrl: undefined } : undefined,
      })),
    };
    await writeFileAtomic(this.stateFilePath, JSON.stringify(snapshot, null, 2)).catch(() => {});
  }

  // On restart, mark any in-flight jobs as failed so they can be retried
  public async loadPersistedState(): Promise<{ recovered: boolean; interruptedCount: number }> {
    try {
      const raw = await fs.readFile(this.stateFilePath, 'utf8');
      const data = JSON.parse(raw) as Partial<BatchSummary>;
      if (!data.batchId || !Array.isArray(data.jobs)) return { recovered: false, interruptedCount: 0 };
      const processingStates: JobState[] = ['Analyzing', 'Preprocessing', 'Tracing', 'Optimizing', 'SVG Generating', 'EPS Exporting', 'Validating'];
      let interruptedCount = 0;
      const recoveredJobs = data.jobs.map((j) => {
        if (processingStates.includes(j.state)) {
          interruptedCount++;
          return {
            ...j,
            state: 'Failed' as JobState,
            stockStatus: 'failed' as const,
            error: 'Interrupted by application restart before completion. Retry to re-run safely.',
            currentStage: 'Interrupted — ready to retry',
          };
        }
        return j;
      });
      this.batchId = data.batchId;
      this.mode = data.mode ?? 'separate';
      this.status = data.status === 'running' ? 'paused' : (data.status ?? 'idle');
      this.startTime = data.startTime ?? null;
      this.completionTime = data.completionTime ?? null;
      this.concurrency = data.concurrency ?? 1;
      if (data.globalSettings) this.globalSettings = data.globalSettings;
      if (data.sheetSettings) this.sheetSettings = data.sheetSettings;
      this.jobs = recoveredJobs;
      return { recovered: true, interruptedCount };
    } catch {
      return { recovered: false, interruptedCount: 0 };
    }
  }

  private emitUpdate(): void {
    this.emit('update', this.getSummary());
  }
}
