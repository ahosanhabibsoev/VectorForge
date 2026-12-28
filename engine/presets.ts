import type {
  ImageAnalysis,
  PresetDefinition,
  SheetLayoutSettings,
  VectorizationSettings,
} from '../shared/types.js';

export const DEFAULT_GLOBAL_SETTINGS: VectorizationSettings = {
  presetId: 'auto',
  detailLevel: 'ultra',
  traceResolution: 'ultra-4k',
  autoUpscale: 'auto',
  edgeSharpen: 30,
  antiAliased: true,
  antiAliasingRejection: 55,
  paletteMode: 'auto',
  colorCount: 16,
  costPerColor: 0.15,
  noiseReduction: 0,
  clusterColors: true,
  detectSharpCorners: true,
  cornerAngleThresholdDeg: 66,
  contourSmoothness: 52,
  bezierErrorTolerance: 0.35,
  nodeReduction: 25,
  minSpeckleArea: 6,
  lineArtBoost: true,
  flattenMode: 'white',
  flattenCustomColor: '#ffffff',
  removeBackground: false,
  backgroundTolerance: 18,
  stackMode: 'cutout',
  strokeBoundaries: false,
  groupByColor: true,
  epsProfile: 'adobe-stock-standalone',
  epsColorMode: 'rgb',
  epsCompactMacros: false,
  artboardScale: 1,
};

export const DEFAULT_SHEET_SETTINGS: SheetLayoutSettings = {
  columns: 0,
  rows: 0,
  horizontalSpacing: 24,
  verticalSpacing: 24,
  marginTop: 40,
  marginRight: 40,
  marginBottom: 40,
  marginLeft: 40,
  objectScale: 1,
  fitToCell: true,
  alignment: 'center',
  order: 'filename',
  artboardWidth: 0,
  artboardHeight: 0,
  exportIndividualEps: true,
  backgroundFill: 'none',
};

/**
 * Clean-room preset definitions inspired by the 10-profile parameter matrix
 * discovered in our architectural study (image_type_code 0..9):
 *   0-2: Aliased / Hard-edged artwork (Low / Medium / High)
 *   3-5: Anti-aliased / Blended artwork (Low / Medium / High)
 *   6-8: Noisy / Scan / Photographic smoothing (Heavy / Medium / Mild)
 *   9:   Crisp / Fast logo & icon preset
 */
export const VECTORFORGE_PRESETS: PresetDefinition[] = [
  {
    id: 'vm_0',
    code: 0,
    name: 'Hard-Edge — Low Detail',
    shortLabel: 'Aliased Low',
    description: 'Strong smoothing for crisp, non-blended artwork with fewer shapes and nodes.',
    categoryHint: ['Icon', 'Logo-like Artwork'],
    settings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presetId: 'vm_0',
      detailLevel: 'low',
      antiAliased: false,
      antiAliasingRejection: 40,
      noiseReduction: 0,
      cornerAngleThresholdDeg: 62,
      contourSmoothness: 65,
      bezierErrorTolerance: 0.7,
      nodeReduction: 55,
      minSpeckleArea: 12,
    },
  },
  {
    id: 'vm_1',
    code: 1,
    name: 'Hard-Edge — Medium Detail',
    shortLabel: 'Aliased Med',
    description: 'Balanced smoothing and detail for flat non-anti-aliased illustrations and icons.',
    categoryHint: ['Icon', 'Flat Illustration'],
    settings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presetId: 'vm_1',
      detailLevel: 'medium',
      antiAliased: false,
      antiAliasingRejection: 40,
      noiseReduction: 0,
      cornerAngleThresholdDeg: 64,
      contourSmoothness: 50,
      bezierErrorTolerance: 0.55,
      nodeReduction: 40,
      minSpeckleArea: 8,
    },
  },
  {
    id: 'vm_2',
    code: 2,
    name: 'Hard-Edge — High Detail',
    shortLabel: 'Aliased High',
    description: 'Preserves fine corners and small color islands on sharp pixel/flat artwork.',
    categoryHint: ['Logo-like Artwork', 'Icon'],
    settings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presetId: 'vm_2',
      detailLevel: 'high',
      antiAliased: false,
      antiAliasingRejection: 30,
      noiseReduction: 0,
      cornerAngleThresholdDeg: 68,
      contourSmoothness: 38,
      bezierErrorTolerance: 0.4,
      nodeReduction: 28,
      minSpeckleArea: 4,
    },
  },
  {
    id: 'vm_3',
    code: 3,
    name: 'Anti-Aliased — Low Detail',
    shortLabel: 'AA Low',
    description: 'Best for softer logos/artwork with blended edges and noticeable JPEG artifacts.',
    categoryHint: ['Flat Illustration', 'Mixed Artwork'],
    settings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presetId: 'vm_3',
      detailLevel: 'low',
      antiAliased: true,
      antiAliasingRejection: 70,
      noiseReduction: 2,
      cornerAngleThresholdDeg: 60,
      contourSmoothness: 60,
      bezierErrorTolerance: 0.5,
      nodeReduction: 45,
      minSpeckleArea: 14,
    },
  },
  {
    id: 'vm_4',
    code: 4,
    name: 'Anti-Aliased — Medium Detail',
    shortLabel: 'AA Med',
    description: 'Default all-rounder for modern PNG/JPG illustrations, stickers, and logos.',
    categoryHint: ['Flat Illustration', 'Logo-like Artwork', 'Icon'],
    settings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presetId: 'vm_4',
      detailLevel: 'medium',
      antiAliased: true,
      antiAliasingRejection: 55,
      noiseReduction: 1,
      cornerAngleThresholdDeg: 68,
      contourSmoothness: 45,
      bezierErrorTolerance: 0.4,
      nodeReduction: 35,
      minSpeckleArea: 6,
    },
  },
  {
    id: 'vm_5',
    code: 5,
    name: 'Anti-Aliased — High Detail',
    shortLabel: 'AA High',
    description: 'High-precision sub-pixel curve fitting for crisp, high-resolution anti-aliased art.',
    categoryHint: ['Logo-like Artwork', 'Flat Illustration'],
    settings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presetId: 'vm_5',
      detailLevel: 'high',
      antiAliased: true,
      antiAliasingRejection: 45,
      noiseReduction: 0,
      cornerAngleThresholdDeg: 75,
      contourSmoothness: 28,
      bezierErrorTolerance: 0.25,
      nodeReduction: 20,
      minSpeckleArea: 3,
    },
  },
  {
    id: 'vm_6',
    code: 6,
    name: 'Noisy / Photo — Heavy Smooth',
    shortLabel: 'Photo Heavy',
    description: 'Aggressive denoising and path simplification for photos or heavily compressed JPGs.',
    categoryHint: ['Photograph'],
    settings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presetId: 'vm_6',
      detailLevel: 'low',
      antiAliased: true,
      antiAliasingRejection: 80,
      noiseReduction: 3,
      paletteMode: 'fixed',
      colorCount: 16,
      cornerAngleThresholdDeg: 55,
      contourSmoothness: 75,
      bezierErrorTolerance: 1.6,
      nodeReduction: 70,
      minSpeckleArea: 35,
    },
  },
  {
    id: 'vm_7',
    code: 7,
    name: 'Scan / Sketch — Medium Smooth',
    shortLabel: 'Scan Med',
    description: 'Removes scanner grain while keeping hand-drawn ink strokes clean and smooth.',
    categoryHint: ['Scan', 'Drawing'],
    settings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presetId: 'vm_7',
      detailLevel: 'medium',
      antiAliased: true,
      antiAliasingRejection: 65,
      noiseReduction: 2,
      paletteMode: 'fixed',
      colorCount: 6,
      cornerAngleThresholdDeg: 60,
      contourSmoothness: 58,
      bezierErrorTolerance: 0.9,
      nodeReduction: 50,
      minSpeckleArea: 18,
    },
  },
  {
    id: 'vm_8',
    code: 8,
    name: 'Drawing — Fine Line',
    shortLabel: 'Drawing',
    description: 'Mild denoising suited for clean line-art drawings and monochrome ink illustrations.',
    categoryHint: ['Drawing'],
    settings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presetId: 'vm_8',
      detailLevel: 'high',
      antiAliased: true,
      antiAliasingRejection: 50,
      noiseReduction: 1,
      paletteMode: 'fixed',
      colorCount: 8,
      cornerAngleThresholdDeg: 65,
      contourSmoothness: 42,
      bezierErrorTolerance: 0.5,
      nodeReduction: 35,
      minSpeckleArea: 10,
    },
  },
  {
    id: 'vm_9',
    code: 9,
    name: 'Crisp Logo — Ultra Precision',
    shortLabel: 'Logo Ultra',
    description: 'Fast ultra-accurate preset for sharp vector-source logos and flat brand icons.',
    categoryHint: ['Logo-like Artwork', 'Icon'],
    settings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presetId: 'vm_9',
      detailLevel: 'ultra',
      antiAliased: false,
      antiAliasingRejection: 35,
      noiseReduction: 0,
      cornerAngleThresholdDeg: 78,
      contourSmoothness: 25,
      bezierErrorTolerance: 0.22,
      nodeReduction: 18,
      minSpeckleArea: 2,
    },
  },
];

export function getPresetById(id: string): PresetDefinition {
  return VECTORFORGE_PRESETS.find((p) => p.id === id) ?? VECTORFORGE_PRESETS[4];
}

export function resolveEffectiveSettings(
  globalSettings: VectorizationSettings,
  override?: Partial<VectorizationSettings>,
): VectorizationSettings {
  const targetPresetId = override?.presetId ?? globalSettings.presetId;
  if (targetPresetId && targetPresetId !== 'custom' && targetPresetId !== 'auto') {
    const preset = getPresetById(targetPresetId);
    return {
      ...preset.settings,
      // Always preserve workflow/export/quality globals unless overridden per-image
      traceResolution: globalSettings.traceResolution,
      autoUpscale: globalSettings.autoUpscale,
      edgeSharpen: globalSettings.edgeSharpen,
      lineArtBoost: globalSettings.lineArtBoost,
      epsProfile: globalSettings.epsProfile,
      epsColorMode: globalSettings.epsColorMode,
      epsCompactMacros: globalSettings.epsCompactMacros,
      artboardScale: globalSettings.artboardScale,
      groupByColor: globalSettings.groupByColor,
      strokeBoundaries: globalSettings.strokeBoundaries,
      stackMode: globalSettings.stackMode,
      flattenMode: globalSettings.flattenMode,
      flattenCustomColor: globalSettings.flattenCustomColor,
      removeBackground: globalSettings.removeBackground,
      backgroundTolerance: globalSettings.backgroundTolerance,
      ...(override ?? {}),
      presetId: preset.id,
    };
  }
  return { ...globalSettings, ...(override ?? {}) };
}

export function recommendPresetForAnalysis(analysis: ImageAnalysis): string {
  switch (analysis.category) {
    case 'Photograph':
      return 'vm_6';
    case 'Scan':
      return 'vm_7';
    case 'Drawing':
      return analysis.noiseScore > 32 ? 'vm_7' : 'vm_8';
    case 'Logo-like Artwork':
      return analysis.detectedAntiAliased ? 'vm_5' : 'vm_9';
    case 'Icon':
      return analysis.detectedAntiAliased ? 'vm_4' : 'vm_2';
    case 'Flat Illustration':
      return analysis.detectedAntiAliased ? 'vm_4' : 'vm_1';
    default:
      return analysis.noiseScore > 40 ? 'vm_3' : 'vm_4';
  }
}
