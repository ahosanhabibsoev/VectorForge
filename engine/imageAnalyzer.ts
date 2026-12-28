import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { DuplicateMatch, ImageAnalysis, ImageCategory, VectorJob } from '../shared/types.js';
import { recommendPresetForAnalysis } from './presets.js';

export const SUPPORTED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

export function isSupportedImageFile(filePath: string): boolean {
  return SUPPORTED_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export function sanitizeBaseName(filename: string): string {
  const base = path.basename(filename, path.extname(filename));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'asset';
}

export async function computeSha256(filePath: string): Promise<string> {
  const buf = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function computeDHash(filePath: string): Promise<string> {
  // 9x8 grayscale difference hash -> 64-bit hex string
  const { data } = await sharp(filePath)
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .greyscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const left = data[y * 9 + x];
      const right = data[y * 9 + x + 1];
      bits += left > right ? '1' : '0';
    }
  }
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

export function hammingDistanceHex(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  let dist = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      dist += x & 1;
      x >>>= 1;
    }
  }
  return dist;
}

function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

export async function analyzeImage(filePath: string): Promise<ImageAnalysis> {
  const stat = await fs.stat(filePath);
  const sha256 = await computeSha256(filePath);
  const img = sharp(filePath);
  const meta = await img.metadata();

  if (!meta.width || !meta.height) {
    throw new Error('Image has invalid or unreadable dimensions.');
  }

  const width = meta.width;
  const height = meta.height;
  const format = (meta.format || path.extname(filePath).slice(1) || 'unknown').toLowerCase();
  const hasAlpha = Boolean(meta.hasAlpha);

  // Sample down to max 256px for fast, low-memory analysis
  const sampleSize = 256;
  const { data, info } = await sharp(filePath)
    .resize(sampleSize, sampleSize, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const sw = info.width;
  const sh = info.height;
  const totalPixels = sw * sh;
  const colorCounts = new Map<number, number>();
  let transparentCount = 0;
  let edgePixels = 0;
  let midGradientPixels = 0; // pixels with moderate gradient (anti-aliasing / smooth shading indicator)
  let noiseAccum = 0;
  let borderR = 0;
  let borderG = 0;
  let borderB = 0;
  let borderCount = 0;

  const gray = new Float32Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    const o = i * 4;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const a = data[o + 3];
    if (a < 24) {
      transparentCount++;
    } else {
      // Quantize mildly (5-bit per channel) for color diversity estimate
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      colorCounts.set(key, (colorCounts.get(key) ?? 0) + 1);
    }
    const y = Math.floor(i / sw);
    const x = i % sw;
    if ((x === 0 || x === sw - 1 || y === 0 || y === sh - 1) && a >= 24) {
      borderR += r;
      borderG += g;
      borderB += b;
      borderCount++;
    }
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  // Edge, gradient, and Laplacian noise estimate
  for (let y = 1; y < sh - 1; y++) {
    for (let x = 1; x < sw - 1; x++) {
      const i = y * sw + x;
      const gx = gray[i + 1] - gray[i - 1];
      const gy = gray[i + sw] - gray[i - sw];
      const mag = Math.hypot(gx, gy);
      if (mag > 45) edgePixels++;
      else if (mag > 8) midGradientPixels++;

      const lap = Math.abs(4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - sw] - gray[i + sw]);
      if (lap < 45) noiseAccum += lap;
    }
  }

  const innerCount = Math.max(1, (sw - 2) * (sh - 2));
  const edgeDensity = Math.min(100, (edgePixels / innerCount) * 100);
  const gradientRatio = Math.min(100, (midGradientPixels / innerCount) * 100);
  const noiseScore = Math.min(100, (noiseAccum / innerCount) * 6.5);
  const transparentPixelRatio = transparentCount / Math.max(1, totalPixels);

  // Shannon entropy of quantized color histogram
  let entropy = 0;
  const opaqueCount = Math.max(1, totalPixels - transparentCount);
  for (const c of colorCounts.values()) {
    const p = c / opaqueCount;
    entropy -= p * Math.log2(p);
  }

  const uniqueColorSample = colorCounts.size;
  const isGrayscaleLike = (() => {
    let satSum = 0;
    let n = 0;
    for (let i = 0; i < totalPixels; i += 4) {
      const o = i * 4;
      if (data[o + 3] < 24) continue;
      const mx = Math.max(data[o], data[o + 1], data[o + 2]);
      const mn = Math.min(data[o], data[o + 1], data[o + 2]);
      satSum += mx - mn;
      n++;
    }
    return n > 0 && satSum / n < 14;
  })();

  // Detect anti-aliasing: significant moderate-gradient transition pixels near sharp edges
  const detectedAntiAliased = gradientRatio > 3.5 || format === 'jpeg' || format === 'jpg';

  // Dominant border background color
  let backgroundHex: string | null = null;
  if (borderCount > 0 && transparentPixelRatio < 0.1) {
    backgroundHex = rgbToHex(borderR / borderCount, borderG / borderCount, borderB / borderCount);
  }

  // Classify image category cleanly
  let category: ImageCategory = 'Mixed Artwork';
  let recommendedWarning: string | undefined;

  if (uniqueColorSample > 900 && gradientRatio > 26 && entropy > 6.6) {
    category = 'Photograph';
    recommendedWarning =
      'Detected photograph-like complexity. EPS vectorization is not recommended for photos on Adobe Stock unless stylized.';
  } else if (isGrayscaleLike && noiseScore > 26 && edgeDensity > 4) {
    category = 'Scan';
  } else if (isGrayscaleLike && uniqueColorSample < 120) {
    category = 'Drawing';
  } else if (Math.max(width, height) <= 512 && uniqueColorSample <= 45) {
    category = 'Icon';
  } else if (uniqueColorSample <= 80 && (transparentPixelRatio > 0.05 || edgeDensity < 20)) {
    category = 'Logo-like Artwork';
  } else if (uniqueColorSample <= 320 && entropy < 5.6) {
    category = 'Flat Illustration';
  } else {
    category = 'Mixed Artwork';
  }

  // Generate thumbnail data URL for fast UI preview
  const thumbBuf = await sharp(filePath)
    .resize(240, 240, { fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 6 })
    .toBuffer();
  const thumbnailDataUrl = `data:image/png;base64,${thumbBuf.toString('base64')}`;

  const dhash = await computeDHash(filePath);

  const partial: ImageAnalysis = {
    width,
    height,
    format,
    fileSizeBytes: stat.size,
    hasAlpha,
    transparentPixelRatio: Number(transparentPixelRatio.toFixed(4)),
    uniqueColorSample,
    entropy: Number(entropy.toFixed(2)),
    noiseScore: Number(noiseScore.toFixed(1)),
    edgeDensity: Number(edgeDensity.toFixed(1)),
    gradientRatio: Number(gradientRatio.toFixed(1)),
    detectedAntiAliased,
    backgroundHex,
    category,
    recommendedPresetId: 'vm_4',
    recommendedWarning,
    sha256,
    dhash,
    thumbnailDataUrl,
  };
  partial.recommendedPresetId = recommendPresetForAnalysis(partial);
  return partial;
}

export function detectDuplicatesAndSimilarity(jobs: VectorJob[]): DuplicateMatch[] {
  const analyzed = jobs.filter((j) => j.analysis && j.state !== 'Cancelled');
  const groups: DuplicateMatch[] = [];
  const usedPairs = new Set<string>();

  for (let i = 0; i < analyzed.length; i++) {
    for (let k = i + 1; k < analyzed.length; k++) {
      const a = analyzed[i];
      const b = analyzed[k];
      if (!a.analysis || !b.analysis) continue;
      const pairKey = [a.id, b.id].sort().join('|');
      if (usedPairs.has(pairKey)) continue;

      if (a.analysis.sha256 === b.analysis.sha256) {
        usedPairs.add(pairKey);
        groups.push({
          groupId: `dup_${crypto.randomBytes(4).toString('hex')}`,
          jobIds: [a.id, b.id],
          kind: 'exact',
          similarityPercent: 100,
          hammingDistance: 0,
        });
      } else {
        const dist = hammingDistanceHex(a.analysis.dhash, b.analysis.dhash);
        if (dist <= 2) {
          usedPairs.add(pairKey);
          groups.push({
            groupId: `dup_${crypto.randomBytes(4).toString('hex')}`,
            jobIds: [a.id, b.id],
            kind: 'identical-visual',
            similarityPercent: Number(((1 - dist / 64) * 100).toFixed(1)),
            hammingDistance: dist,
          });
        } else if (dist <= 6) {
          // Conservative threshold so similar-but-different designs aren't flagged harshly
          usedPairs.add(pairKey);
          groups.push({
            groupId: `dup_${crypto.randomBytes(4).toString('hex')}`,
            jobIds: [a.id, b.id],
            kind: 'similar',
            similarityPercent: Number(((1 - dist / 64) * 100).toFixed(1)),
            hammingDistance: dist,
          });
        }
      }
    }
  }
  return groups;
}
