export type BatchMode = 'separate' | 'sheet';

export type ImageCategory =
  | 'Photograph'
  | 'Flat Illustration'
  | 'Logo-like Artwork'
  | 'Icon'
  | 'Drawing'
  | 'Scan'
  | 'Mixed Artwork';

export type JobState =
  | 'Imported'
  | 'Waiting'
  | 'Analyzing'
  | 'Ready'
  | 'Preprocessing'
  | 'Tracing'
  | 'Optimizing'
  | 'SVG Generating'
  | 'EPS Exporting'
  | 'Validating'
  | 'Completed'
  | 'Completed with Warnings'
  | 'Failed'
  | 'Skipped'
  | 'Cancelled';

export type PaletteMode = 'auto' | 'flexible' | 'fixed' | 'unlimited';
export type FlattenMode = 'transparent' | 'white' | 'custom';
export type StackMode = 'cutout' | 'stacked';
export type EpsProfile = 'adobe-stock-standalone' | 'adobe-stock-icon-sheet' | 'epsf-general';
export type EpsColorMode = 'rgb' | 'cmyk';
export type ConcurrencyMode = 1 | 2 | 4 | 'auto';
export type SheetAlignment = 'center' | 'top-left' | 'bottom-center';
export type SheetOrder = 'filename' | 'upload' | 'category' | 'size';
export type DetailLevel = 'low' | 'medium' | 'high' | 'ultra';
export type UpscaleMode = 'auto' | 'off' | '2x' | '4x';
export type TraceResolutionMode = 'ultra-4k' | 'native' | '2560' | '1920';

export interface VectorizationSettings {
  presetId: string; // e.g. 'vm_0' .. 'vm_9' | 'custom'
  detailLevel: DetailLevel;
  traceResolution: TraceResolutionMode; // default 'ultra-4k' (up to 4096px)
  autoUpscale: UpscaleMode; // default 'auto' (4x <= 350px, 2x <= 750px)
  edgeSharpen: number; // 0..100 (pre-trace crispness recovery for low-res/blurry art)
  antiAliased: boolean;
  antiAliasingRejection: number; // 0..100
  paletteMode: PaletteMode;
  colorCount: number; // 2..64
  costPerColor: number; // MDL penalty inspired by PaletteFinder::cost_per_color (0.05..0.5)
  noiseReduction: number; // 0..3
  clusterColors: boolean;
  detectSharpCorners: boolean;
  cornerAngleThresholdDeg: number; // e.g. 55..135 deg
  contourSmoothness: number; // 0..100
  bezierErrorTolerance: number; // px (0.15..6.0)
  nodeReduction: number; // 0..100
  minSpeckleArea: number; // pixels (0..500)
  lineArtBoost: boolean; // adaptive crisp thresholding for monochrome/sketch/ink line art
  flattenMode: FlattenMode;
  flattenCustomColor: string; // hex
  removeBackground: boolean;
  backgroundTolerance: number; // 0..100
  stackMode: StackMode; // 'cutout' vs 'stacked' (cake_stack_mode)
  strokeBoundaries: boolean;
  groupByColor: boolean;
  epsProfile: EpsProfile;
  epsColorMode: EpsColorMode;
  epsCompactMacros: boolean;
  artboardScale: number; // multiplier for EPS pt dimensions
}

export interface SheetLayoutSettings {
  columns: number; // 0 = auto
  rows: number; // 0 = auto
  horizontalSpacing: number; // pt
  verticalSpacing: number; // pt
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  objectScale: number; // 0.1..5.0
  fitToCell: boolean;
  alignment: SheetAlignment;
  order: SheetOrder;
  artboardWidth: number; // pt (0 = auto)
  artboardHeight: number; // pt (0 = auto)
  exportIndividualEps: boolean;
  backgroundFill: 'none' | 'white';
}

export interface ImageAnalysis {
  width: number;
  height: number;
  format: string;
  fileSizeBytes: number;
  hasAlpha: boolean;
  transparentPixelRatio: number;
  uniqueColorSample: number;
  entropy: number;
  noiseScore: number; // 0..100
  edgeDensity: number; // 0..100
  gradientRatio: number; // 0..100 (helps detect anti-aliasing / photos)
  detectedAntiAliased: boolean;
  backgroundHex: string | null;
  category: ImageCategory;
  recommendedPresetId: string;
  recommendedWarning?: string;
  sha256: string;
  dhash: string; // 64-bit hex perceptual hash
  thumbnailDataUrl?: string;
}

export interface QualityMetrics {
  pathCount: number;
  subpathCount: number;
  nodeCount: number;
  curveSegmentCount: number;
  lineSegmentCount: number;
  colorCount: number;
  speckleCountRemoved: number;
  svgSizeBytes: number;
  epsSizeBytes: number;
  edgeQualityScore: number; // 0..100
  paletteQualityScore: number; // 0..100
  renderingSimilarityScore: number | null; // 0..100 (100 - normalized RMSE)
  rmse: number | null;
  tracingDurationMs: number;
}

export interface PreflightCheckItem {
  code: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface PreflightReport {
  profile: EpsProfile;
  passed: boolean;
  hasWarnings: boolean;
  needsManualReview: boolean;
  ghostscriptAvailable: boolean;
  ghostscriptVersion: string | null;
  epsSyntaxValid: boolean;
  hasEmbeddedRaster: boolean;
  rasterOperatorsFound: string[];
  hasTransparencyOps: boolean;
  boundingBox: [number, number, number, number] | null;
  artboardAreaPt2: number;
  nodeCount: number;
  pathCount: number;
  fileSizeBytes: number;
  checks: PreflightCheckItem[];
  warnings: string[];
  errors: string[];
  renderedPreviewPath: string | null;
}

export interface DuplicateMatch {
  groupId: string;
  jobIds: string[];
  kind: 'exact' | 'identical-visual' | 'similar';
  similarityPercent: number;
  hammingDistance: number;
  resolvedAction?: 'keep-both' | 'skip-duplicate' | 'removed';
}

export interface JobOutputs {
  svgPath?: string;
  epsPath?: string;
  previewPath?: string;
  preflightJsonPath?: string;
  logPath?: string;
  svgUrl?: string;
  epsUrl?: string;
  previewUrl?: string;
  sourceUrl?: string;
}

export interface VectorJob {
  id: string;
  batchId: string;
  orderIndex: number;
  originalPath: string;
  originalName: string;
  safeBaseName: string;
  state: JobState;
  progress: number; // 0..100
  currentStage: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  analysis?: ImageAnalysis;
  settingsOverride?: Partial<VectorizationSettings>;
  effectivePresetId?: string;
  metrics?: QualityMetrics;
  preflight?: PreflightReport;
  outputs: JobOutputs;
  warnings: string[];
  error?: string;
  errorDetails?: string;
  attempts: number;
  stockStatus: 'pending' | 'vectorized' | 'exported' | 'passed-preflight' | 'needs-review' | 'failed' | 'skipped';
}

export interface BatchSummary {
  batchId: string;
  mode: BatchMode;
  status: 'idle' | 'running' | 'paused' | 'completed' | 'completed-with-warnings' | 'cancelled';
  startTime: string | null;
  completionTime: string | null;
  outputDir: string;
  totalImported: number;
  waitingCount: number;
  processingCount: number;
  completedCount: number;
  warningCount: number;
  failedCount: number;
  skippedCount: number;
  cancelledCount: number;
  vectorizedCount: number;
  exportedCount: number;
  passedPreflightCount: number;
  needsManualReviewCount: number;
  totalDurationMs: number;
  averageDurationMs: number;
  combinedSheetEpsPath?: string;
  combinedSheetSvgPath?: string;
  combinedSheetPreviewPath?: string;
  combinedSheetPreflight?: PreflightReport;
  summaryHtmlPath?: string;
  summaryJsonPath?: string;
  zipBackupPath?: string;
  memoryUsageMb: number;
  memoryWarning?: string;
  concurrency: ConcurrencyMode;
  effectiveWorkers: number;
  duplicates: DuplicateMatch[];
  jobs: VectorJob[];
  globalSettings: VectorizationSettings;
  sheetSettings: SheetLayoutSettings;
}

export interface PresetDefinition {
  id: string;
  code: number;
  name: string;
  shortLabel: string;
  description: string;
  categoryHint: ImageCategory[];
  settings: VectorizationSettings;
}

export interface VectorPoint {
  x: number;
  y: number;
}

export interface CubicSegment {
  type: 'C';
  p1: VectorPoint;
  p2: VectorPoint;
  p3: VectorPoint;
}

export interface LineSegment {
  type: 'L';
  p: VectorPoint;
}

export type PathSegment = CubicSegment | LineSegment;

export interface VectorSubpath {
  start: VectorPoint;
  segments: PathSegment[];
  closed: boolean;
}

export interface VectorShape {
  id: number;
  colorHex: string;
  r: number;
  g: number;
  b: number;
  area: number;
  subpaths: VectorSubpath[];
}

export interface VectorDocument {
  width: number;
  height: number;
  shapes: VectorShape[];
  palette: Array<{ hex: string; r: number; g: number; b: number; pixelCount: number }>;
  backgroundRemovedHex: string | null;
  specklesRemoved: number;
}
