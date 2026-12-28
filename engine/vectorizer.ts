import sharp from 'sharp';
import type {
  PathSegment,
  VectorDocument,
  VectorizationSettings,
  VectorPoint,
  VectorShape,
  VectorSubpath,
} from '../shared/types.js';

interface RGB {
  r: number;
  g: number;
  b: number;
}

function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 255,
      g: parseInt(clean[1] + clean[1], 16) || 255,
      b: parseInt(clean[2] + clean[2], 16) || 255,
    };
  }
  return {
    r: parseInt(clean.slice(0, 2), 16) || 255,
    g: parseInt(clean.slice(2, 4), 16) || 255,
    b: parseInt(clean.slice(4, 6), 16) || 255,
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

// Perceptual RGB squared distance (redmean-weighted)
function colorDistSq(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db;
}

// ---------------------------------------------------------------------------
// STAGE 1: Edge-preserving Bilateral Filter
// ---------------------------------------------------------------------------
function bilateralFilter(
  rgb: Uint8Array,
  alphaMask: Uint8Array,
  width: number,
  height: number,
  strength: number,
): Uint8Array {
  if (strength <= 0) return rgb;
  const out = new Uint8Array(rgb.length);
  const radius = strength >= 3 ? 2 : 1;
  const sigmaColor = strength === 1 ? 20 : strength === 2 ? 34 : 50;
  const inv2SC2 = 1 / (2 * sigmaColor * sigmaColor);
  const inv2SS2 = 1 / (2 * (radius * 0.9) * (radius * 0.9));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const o = idx * 3;
      if (alphaMask[idx] === 0) {
        out[o] = rgb[o];
        out[o + 1] = rgb[o + 1];
        out[o + 2] = rgb[o + 2];
        continue;
      }
      const cr = rgb[o];
      const cg = rgb[o + 1];
      const cb = rgb[o + 2];
      let sr = 0, sg = 0, sb = 0, sw = 0;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);

      for (let ny = y0; ny <= y1; ny++) {
        for (let nx = x0; nx <= x1; nx++) {
          const nIdx = ny * width + nx;
          if (alphaMask[nIdx] === 0) continue;
          const no = nIdx * 3;
          const nr = rgb[no];
          const ng = rgb[no + 1];
          const nb = rgb[no + 2];
          const dc2 = (nr - cr) ** 2 + (ng - cg) ** 2 + (nb - cb) ** 2;
          const ds2 = (nx - x) ** 2 + (ny - y) ** 2;
          const w = Math.exp(-dc2 * inv2SC2 - ds2 * inv2SS2);
          sr += nr * w;
          sg += ng * w;
          sb += nb * w;
          sw += w;
        }
      }
      out[o] = sw > 0 ? Math.round(sr / sw) : cr;
      out[o + 1] = sw > 0 ? Math.round(sg / sw) : cg;
      out[o + 2] = sw > 0 ? Math.round(sb / sw) : cb;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// STAGE 2: 16x16x16 3D RGB Histogram + 26-Connected Peak Palette Discovery
// ---------------------------------------------------------------------------
function computeEdgeGradient(rgb: Uint8Array, alphaMask: Uint8Array, width: number, height: number): Float32Array {
  const grad = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (alphaMask[i] === 0) continue;
      const oL = (i - 1) * 3;
      const oR = (i + 1) * 3;
      const oU = (i - width) * 3;
      const oD = (i + width) * 3;
      const dx = Math.hypot(rgb[oR] - rgb[oL], rgb[oR + 1] - rgb[oL + 1], rgb[oR + 2] - rgb[oL + 2]);
      const dy = Math.hypot(rgb[oD] - rgb[oU], rgb[oD + 1] - rgb[oU + 1], rgb[oD + 2] - rgb[oU + 2]);
      grad[i] = Math.hypot(dx, dy);
    }
  }
  return grad;
}

function discoverPalette(
  rgb: Uint8Array,
  alphaMask: Uint8Array,
  grad: Float32Array,
  width: number,
  height: number,
  settings: VectorizationSettings,
): RGB[] {
  const n = width * height;
  const BINS = 16;
  const hist = new Uint32Array(BINS * BINS * BINS);
  const sumR = new Float64Array(BINS * BINS * BINS);
  const sumG = new Float64Array(BINS * BINS * BINS);
  const sumB = new Float64Array(BINS * BINS * BINS);

  const edgeCut = settings.antiAliased ? 36 : 120;
  let opaqueCount = 0;

  for (let i = 0; i < n; i++) {
    if (alphaMask[i] === 0) continue;
    opaqueCount++;
    if (grad[i] > edgeCut) continue;
    const o = i * 3;
    const r = rgb[o], g = rgb[o + 1], b = rgb[o + 2];
    const bi = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    hist[bi]++;
    sumR[bi] += r;
    sumG[bi] += g;
    sumB[bi] += b;
  }

  if (opaqueCount === 0) return [{ r: 0, g: 0, b: 0 }];
  let totalHist = 0;
  for (let i = 0; i < hist.length; i++) totalHist += hist[i];
  if (totalHist < Math.min(100, opaqueCount * 0.05)) {
    for (let i = 0; i < n; i++) {
      if (alphaMask[i] === 0) continue;
      const o = i * 3;
      const r = rgb[o], g = rgb[o + 1], b = rgb[o + 2];
      const bi = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      hist[bi]++;
      sumR[bi] += r;
      sumG[bi] += g;
      sumB[bi] += b;
      totalHist++;
    }
  }

  interface Peak { r: number; g: number; b: number; count: number; }
  const peaks: Peak[] = [];
  for (let br = 0; br < BINS; br++) {
    for (let bg = 0; bg < BINS; bg++) {
      for (let bb = 0; bb < BINS; bb++) {
        const bi = (br << 8) | (bg << 4) | bb;
        const c = hist[bi];
        if (c < 4) continue;
        let isPeak = true;
        for (let dr = -1; dr <= 1 && isPeak; dr++) {
          const nr = br + dr;
          if (nr < 0 || nr >= BINS) continue;
          for (let dg = -1; dg <= 1 && isPeak; dg++) {
            const ng = bg + dg;
            if (ng < 0 || ng >= BINS) continue;
            for (let db = -1; db <= 1 && isPeak; db++) {
              if (dr === 0 && dg === 0 && db === 0) continue;
              const nb = bb + db;
              if (nb < 0 || nb >= BINS) continue;
              const nbi = (nr << 8) | (ng << 4) | nb;
              if (hist[nbi] > c || (hist[nbi] === c && nbi < bi)) isPeak = false;
            }
          }
        }
        if (isPeak) {
          peaks.push({ r: sumR[bi] / c, g: sumG[bi] / c, b: sumB[bi] / c, count: c });
        }
      }
    }
  }
  peaks.sort((a, b) => b.count - a.count);

  const maxK =
    settings.paletteMode === 'fixed'
      ? Math.max(2, Math.min(64, settings.colorCount))
      : settings.paletteMode === 'unlimited'
        ? 48
        : Math.max(2, Math.min(32, settings.colorCount));

  const minClusterDistSq = settings.clusterColors ? 1850 : 620;
  const minPeakFraction =
    settings.paletteMode === 'auto'
      ? Math.max(0.0045, settings.costPerColor * 0.03)
      : settings.paletteMode === 'unlimited'
        ? 0.0005
        : 0.002;

  const palette: RGB[] = [];
  for (const pk of peaks) {
    if (palette.length >= maxK) break;
    if (palette.length >= 2 && settings.paletteMode !== 'fixed' && pk.count / totalHist < minPeakFraction) continue;
    if (!palette.some((p) => colorDistSq(p.r, p.g, p.b, pk.r, pk.g, pk.b) < minClusterDistSq)) {
      palette.push({ r: pk.r, g: pk.g, b: pk.b });
    }
  }

  if (palette.length < 2 || (settings.paletteMode === 'fixed' && palette.length < maxK)) {
    const stride = Math.max(1, Math.floor(n / 6000));
    while (palette.length < (settings.paletteMode === 'fixed' ? maxK : Math.min(2, maxK))) {
      let bestDist = -1;
      let bestRgb: RGB | null = null;
      for (let i = 0; i < n; i += stride) {
        if (alphaMask[i] === 0) continue;
        const o = i * 3;
        const r = rgb[o], g = rgb[o + 1], b = rgb[o + 2];
        let minD = Infinity;
        for (const p of palette) {
          const d = colorDistSq(p.r, p.g, p.b, r, g, b);
          if (d < minD) minD = d;
        }
        if (minD > bestDist) {
          bestDist = minD;
          bestRgb = { r, g, b };
        }
      }
      if (!bestRgb || (palette.length >= 2 && bestDist < 120)) break;
      palette.push(bestRgb);
    }
  }

  // Refine palette centers with core-pixel (low-gradient) weighting so colors stay
  // RICH & EXACT — never washed-out muddy gray from anti-aliased edge pixels!
  const sampleIdx: number[] = [];
  const stride = Math.max(1, Math.floor(n / 40000));
  for (let i = 0; i < n; i += stride) {
    if (alphaMask[i] === 0) continue;
    if (grad[i] <= edgeCut * 1.15) sampleIdx.push(i);
  }
  if (sampleIdx.length >= palette.length * 4) {
    const k = palette.length;
    const accR = new Float64Array(k);
    const accG = new Float64Array(k);
    const accB = new Float64Array(k);
    const accW = new Float64Array(k);
    for (let iter = 0; iter < 6; iter++) {
      accR.fill(0); accG.fill(0); accB.fill(0); accW.fill(0);
      for (const i of sampleIdx) {
        const o = i * 3;
        const r = rgb[o], g = rgb[o + 1], b = rgb[o + 2];
        let best = 0; let bestD = Infinity;
        for (let c = 0; c < k; c++) {
          const d = colorDistSq(palette[c].r, palette[c].g, palette[c].b, r, g, b);
          if (d < bestD) { bestD = d; best = c; }
        }
        // Heavily favor flat interior core pixels over transition pixels!
        const w = 1 / (1 + (grad[i] / 8) * (grad[i] / 8));
        accR[best] += r * w; accG[best] += g * w; accB[best] += b * w; accW[best] += w;
      }
      for (let c = 0; c < k; c++) {
        if (accW[c] > 0) {
          palette[c] = { r: accR[c] / accW[c], g: accG[c] / accW[c], b: accB[c] / accW[c] };
        }
      }
    }
  }

  // Deepen dark/near-black and brighten near-white colors using actual core pixels
  // (fixes washed-out #515151 gray lines -> pure #000000 jet black, #fcfcfc -> pure #ffffff!)
  const isGrayscale = (p: RGB) => Math.max(Math.abs(p.r - p.g), Math.abs(p.g - p.b), Math.abs(p.r - p.b)) <= 16;
  const allGray = palette.every(isGrayscale);

  // Sample extreme percentiles per cluster for rich pure-core ink tones
  const clusterLums: number[][] = palette.map(() => []);
  const coreStride = Math.max(1, Math.floor(n / 50000));
  for (let i = 0; i < n; i += coreStride) {
    if (alphaMask[i] === 0) continue;
    const o = i * 3;
    const r = rgb[o], g = rgb[o + 1], b = rgb[o + 2];
    let best = 0; let bestD = Infinity;
    for (let c = 0; c < palette.length; c++) {
      const d = colorDistSq(palette[c].r, palette[c].g, palette[c].b, r, g, b);
      if (d < bestD) { bestD = d; best = c; }
    }
    clusterLums[best].push(0.299 * r + 0.587 * g + 0.114 * b);
  }

  for (let c = 0; c < palette.length; c++) {
    const p = palette[c];
    const lum = 0.299 * p.r + 0.587 * p.g + 0.114 * p.b;
    const lums = clusterLums[c].sort((a, b) => a - b);
    const p10 = lums.length >= 10 ? lums[Math.floor(lums.length * 0.1)] : lum;
    const p90 = lums.length >= 10 ? lums[Math.floor(lums.length * 0.9)] : lum;

    if (isGrayscale(p)) {
      if (lum >= 235 || p90 >= 250) {
        // Pure crisp white background
        palette[c] = { r: 255, g: 255, b: 255 };
      } else if (lum <= 135 && (allGray && palette.length <= 3 ? p10 <= 95 : p10 <= 45)) {
        // Pure jet black ink (eliminates muddy gray strokes!)
        palette[c] = { r: 0, g: 0, b: 0 };
      }
    }
  }

  if (settings.clusterColors && settings.paletteMode !== 'fixed' && palette.length > 2) {
    const merged: RGB[] = [];
    for (const p of palette) {
      if (!merged.some((m) => colorDistSq(m.r, m.g, m.b, p.r, p.g, p.b) < 900)) {
        merged.push({ r: Math.round(p.r), g: Math.round(p.g), b: Math.round(p.b) });
      }
    }
    return merged.length > 0 ? merged : palette;
  }

  return palette.map((p) => ({ r: Math.round(p.r), g: Math.round(p.g), b: Math.round(p.b) }));
}

// ---------------------------------------------------------------------------
// STAGE 3: Segmentation + Anti-Aliasing Fringe Rejection + Speckle Removal
// ---------------------------------------------------------------------------
function segmentPixels(
  rgb: Uint8Array,
  alphaMask: Uint8Array,
  grad: Float32Array,
  palette: RGB[],
  width: number,
  height: number,
  settings: VectorizationSettings,
): Int32Array {
  const n = width * height;
  const labels = new Int32Array(n).fill(-1);
  const k = palette.length;

  for (let i = 0; i < n; i++) {
    if (alphaMask[i] === 0) continue;
    const o = i * 3;
    const r = rgb[o], g = rgb[o + 1], b = rgb[o + 2];
    let best = 0; let bestD = Infinity;
    for (let c = 0; c < k; c++) {
      const d = colorDistSq(palette[c].r, palette[c].g, palette[c].b, r, g, b);
      if (d < bestD) { bestD = d; best = c; }
    }
    labels[i] = best;
  }

  if (settings.antiAliased && settings.antiAliasingRejection > 0 && k >= 3) {
    // Run more AA fringe rejection passes when super-sampled so wider transition bands collapse cleanly!
    const passes = settings.antiAliasingRejection >= 60 ? 3 : 2;
    const tol = 26 + settings.antiAliasingRejection * 0.55;
    const tolSq = tol * tol;
    const next = new Int32Array(labels);

    for (let pass = 0; pass < passes; pass++) {
      next.set(labels);
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const i = y * width + x;
          const li = labels[i];
          if (li < 0) continue;
          const o = i * 3;
          const r = rgb[o], g = rgb[o + 1], b = rgb[o + 2];
          const pairs: Array<[number, number]> = [
            [labels[i - 1], labels[i + 1]],
            [labels[i - width], labels[i + width]],
            [labels[i - width - 1], labels[i + width + 1]],
            [labels[i - width + 1], labels[i + width - 1]],
          ];
          for (const [la, lb] of pairs) {
            if (la < 0 || lb < 0 || la === li || lb === li) continue;
            if (la === lb) { next[i] = la; break; }
            const A = palette[la]; const B = palette[lb];
            const abx = B.r - A.r, aby = B.g - A.g, abz = B.b - A.b;
            const abLen2 = abx * abx + aby * aby + abz * abz;
            if (abLen2 < 100) continue;
            const t = ((r - A.r) * abx + (g - A.g) * aby + (b - A.b) * abz) / abLen2;
            if (t >= 0.05 && t <= 0.95) {
              const pr = A.r + t * abx, pg = A.g + t * aby, pb = A.b + t * abz;
              if ((r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2 < tolSq && grad[i] > 8) {
                next[i] = t < 0.5 ? la : lb;
                break;
              }
            }
          }
        }
      }
      labels.set(next);
    }
  }
  return labels;
}

function removeSpecklesAndRelabel(
  labels: Int32Array,
  width: number,
  height: number,
  minArea: number,
): { regionMap: Int32Array; regionColorIdx: number[]; regionArea: number[]; specklesRemoved: number } {
  const n = width * height;
  const visited = new Uint8Array(n);
  const regionMap = new Int32Array(n).fill(-1);
  const regionColorIdx: number[] = [];
  const regionArea: number[] = [];
  const stack: number[] = [];

  const buildRegions = () => {
    visited.fill(0);
    regionMap.fill(-1);
    regionColorIdx.length = 0;
    regionArea.length = 0;
    for (let i = 0; i < n; i++) {
      if (visited[i] || labels[i] < 0) continue;
      const color = labels[i];
      const rid = regionColorIdx.length;
      let area = 0;
      stack.length = 0;
      stack.push(i);
      visited[i] = 1;
      while (stack.length > 0) {
        const cur = stack.pop()!;
        regionMap[cur] = rid;
        area++;
        const x = cur % width;
        const y = (cur - x) / width;
        if (x > 0 && !visited[cur - 1] && labels[cur - 1] === color) { visited[cur - 1] = 1; stack.push(cur - 1); }
        if (x < width - 1 && !visited[cur + 1] && labels[cur + 1] === color) { visited[cur + 1] = 1; stack.push(cur + 1); }
        if (y > 0 && !visited[cur - width] && labels[cur - width] === color) { visited[cur - width] = 1; stack.push(cur - width); }
        if (y < height - 1 && !visited[cur + width] && labels[cur + width] === color) { visited[cur + width] = 1; stack.push(cur + width); }
      }
      regionColorIdx.push(color);
      regionArea.push(area);
    }
  };

  buildRegions();
  let specklesRemoved = 0;

  if (minArea > 0) {
    // O(n) single-pass collection of pixels belonging to small regions ONLY
    const smallPixelsByRid = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const rid = regionMap[i];
      if (rid >= 0 && regionArea[rid] < minArea) {
        let list = smallPixelsByRid.get(rid);
        if (!list) {
          list = [];
          smallPixelsByRid.set(rid, list);
        }
        list.push(i);
      }
    }

    const updates: Array<{ idx: number; newLabel: number }> = [];
    for (const [rid, pixels] of smallPixelsByRid.entries()) {
      const nbrCounts = new Map<number, number>();
      for (const i of pixels) {
        const x = i % width;
        const y = (i - x) / width;
        if (x > 0 && regionMap[i - 1] !== rid && labels[i - 1] >= 0) {
          nbrCounts.set(labels[i - 1], (nbrCounts.get(labels[i - 1]) ?? 0) + 1);
        }
        if (x < width - 1 && regionMap[i + 1] !== rid && labels[i + 1] >= 0) {
          nbrCounts.set(labels[i + 1], (nbrCounts.get(labels[i + 1]) ?? 0) + 1);
        }
        if (y > 0 && regionMap[i - width] !== rid && labels[i - width] >= 0) {
          nbrCounts.set(labels[i - width], (nbrCounts.get(labels[i - width]) ?? 0) + 1);
        }
        if (y < height - 1 && regionMap[i + width] !== rid && labels[i + width] >= 0) {
          nbrCounts.set(labels[i + width], (nbrCounts.get(labels[i + width]) ?? 0) + 1);
        }
      }
      let bestLabel = -1; let bestCnt = 0;
      for (const [nl, cnt] of nbrCounts.entries()) {
        if (cnt > bestCnt) { bestCnt = cnt; bestLabel = nl; }
      }
      if (bestLabel >= 0) {
        specklesRemoved++;
        for (const p of pixels) updates.push({ idx: p, newLabel: bestLabel });
      }
    }
    if (updates.length > 0) {
      for (const u of updates) labels[u.idx] = u.newLabel;
      buildRegions();
    }
  }
  return { regionMap, regionColorIdx, regionArea, specklesRemoved };
}

function removeBorderBackground(
  labels: Int32Array,
  palette: RGB[],
  width: number,
  height: number,
  tolerance: number,
): string | null {
  const borderCounts = new Map<number, number>();
  for (let x = 0; x < width; x++) {
    const t = labels[x]; const b = labels[(height - 1) * width + x];
    if (t >= 0) borderCounts.set(t, (borderCounts.get(t) ?? 0) + 1);
    if (b >= 0) borderCounts.set(b, (borderCounts.get(b) ?? 0) + 1);
  }
  for (let y = 0; y < height; y++) {
    const l = labels[y * width]; const r = labels[y * width + width - 1];
    if (l >= 0) borderCounts.set(l, (borderCounts.get(l) ?? 0) + 1);
    if (r >= 0) borderCounts.set(r, (borderCounts.get(r) ?? 0) + 1);
  }
  let bgLabel = -1; let maxCnt = 0; let totalBorder = 0;
  for (const [lbl, cnt] of borderCounts.entries()) {
    totalBorder += cnt;
    if (cnt > maxCnt) { maxCnt = cnt; bgLabel = lbl; }
  }
  if (bgLabel < 0 || maxCnt < totalBorder * 0.25) return null;

  const bgRgb = palette[bgLabel];
  const tolSq = (tolerance * 2.55) ** 2;
  const isBg = (lbl: number) =>
    lbl === bgLabel || (lbl >= 0 && colorDistSq(palette[lbl].r, palette[lbl].g, palette[lbl].b, bgRgb.r, bgRgb.g, bgRgb.b) <= tolSq);

  const stack: number[] = [];
  const seen = new Uint8Array(width * height);
  const push = (idx: number) => {
    if (seen[idx] || !isBg(labels[idx])) return;
    seen[idx] = 1; stack.push(idx);
  };
  for (let x = 0; x < width; x++) { push(x); push((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { push(y * width); push(y * width + width - 1); }
  while (stack.length > 0) {
    const cur = stack.pop()!;
    labels[cur] = -1;
    const x = cur % width;
    const y = (cur - x) / width;
    if (x > 0) push(cur - 1);
    if (x < width - 1) push(cur + 1);
    if (y > 0) push(cur - width);
    if (y < height - 1) push(cur + width);
  }
  return rgbToHex(bgRgb.r, bgRgb.g, bgRgb.b);
}

// ---------------------------------------------------------------------------
// STAGE 4: SHARED TOPOLOGICAL BOUNDARY ARC GRAPH (Zero gaps, zero bleed!)
//
// Every boundary edge between two regions (ridA, ridB) is extracted into a
// canonical undirected arc terminating at junction vertices (degree != 2).
// Each arc is smoothed, corner-split, RDP-simplified, and Bézier-fitted ONCE,
// then assembled forward or reversed into each region's closed loops!
// ---------------------------------------------------------------------------
function vKey(x: number, y: number, stride: number): number {
  return y * stride + x;
}

function vFromKey(k: number, stride: number): VectorPoint {
  const x = k % stride;
  return { x, y: (k - x) / stride };
}

interface RawDirEdge {
  u: number;
  v: number;
  rightRid: number; // region to the right in screen coords (+y down)
  leftRid: number;  // region to the left (-1 = outside)
}

interface SharedArc {
  id: number;
  points: VectorPoint[]; // from startV to endV (pixel grid coordinates)
  isClosedLoop: boolean;
  startV: number;
  endV: number;
  rightRid: number; // region on the right of startV -> endV
  leftRid: number;  // region on the left of startV -> endV
  fitted: PathSegment[]; // fitted in startV -> endV order (already scaled to original coords!)
  fittedStart: VectorPoint;
}

function reverseSegments(start: VectorPoint, segs: PathSegment[]): { start: VectorPoint; segs: PathSegment[] } {
  const out: PathSegment[] = [];
  // Compute endpoint of each segment
  const ends: VectorPoint[] = [];
  let cur = start;
  for (const s of segs) {
    cur = s.type === 'C' ? s.p3 : s.p;
    ends.push(cur);
  }
  const newStart = ends.length > 0 ? ends[ends.length - 1] : start;
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    const prevPt = i === 0 ? start : ends[i - 1];
    if (s.type === 'C') {
      out.push({ type: 'C', p1: s.p2, p2: s.p1, p3: prevPt });
    } else {
      out.push({ type: 'L', p: prevPt });
    }
  }
  return { start: newStart, segs: out };
}

// Smooth an OPEN polyline keeping its two endpoints mathematically FIXED
// (with strict maxDrift clamp so straight lines can NEVER bow or wobble!)
function smoothOpenPolyline(
  pts: VectorPoint[],
  iterations: number,
  alpha: number,
  maxDrift: number,
): VectorPoint[] {
  const n = pts.length;
  if (n < 3 || iterations <= 0) return pts.map((p) => ({ x: p.x, y: p.y }));
  const orig = pts.map((p) => ({ x: p.x, y: p.y }));
  let cur = pts.map((p) => ({ x: p.x, y: p.y }));
  let tmp = pts.map((p) => ({ x: p.x, y: p.y }));

  for (let it = 0; it < iterations; it++) {
    tmp[0] = { x: orig[0].x, y: orig[0].y };
    tmp[n - 1] = { x: orig[n - 1].x, y: orig[n - 1].y };
    for (let i = 1; i < n - 1; i++) {
      let nx = cur[i].x + alpha * ((cur[i - 1].x + cur[i + 1].x) * 0.5 - cur[i].x);
      let ny = cur[i].y + alpha * ((cur[i - 1].y + cur[i + 1].y) * 0.5 - cur[i].y);
      const dx = nx - orig[i].x;
      const dy = ny - orig[i].y;
      const d = Math.hypot(dx, dy);
      if (d > maxDrift) {
        nx = orig[i].x + (dx / d) * maxDrift;
        ny = orig[i].y + (dy / d) * maxDrift;
      }
      tmp[i].x = nx;
      tmp[i].y = ny;
    }
    const swap = cur; cur = tmp; tmp = swap;
  }
  return cur;
}

function smoothClosedPolyline(
  pts: VectorPoint[],
  iterations: number,
  alpha: number,
  maxDrift: number,
): VectorPoint[] {
  const n = pts.length;
  if (n < 4 || iterations <= 0) return pts.map((p) => ({ x: p.x, y: p.y }));
  const orig = pts.map((p) => ({ x: p.x, y: p.y }));
  let cur = pts.map((p) => ({ x: p.x, y: p.y }));
  let tmp = pts.map((p) => ({ x: p.x, y: p.y }));

  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < n; i++) {
      const prev = cur[(i - 1 + n) % n];
      const next = cur[(i + 1) % n];
      let nx = cur[i].x + alpha * ((prev.x + next.x) * 0.5 - cur[i].x);
      let ny = cur[i].y + alpha * ((prev.y + next.y) * 0.5 - cur[i].y);
      const dx = nx - orig[i].x;
      const dy = ny - orig[i].y;
      const d = Math.hypot(dx, dy);
      if (d > maxDrift) {
        nx = orig[i].x + (dx / d) * maxDrift;
        ny = orig[i].y + (dy / d) * maxDrift;
      }
      tmp[i].x = nx;
      tmp[i].y = ny;
    }
    const swap = cur; cur = tmp; tmp = swap;
  }
  return cur;
}

// Detect true geometric corners on a smoothed polyline (open or closed).
// Multi-scale window ensures pixel staircases never trigger false corners while
// 35°–90° logo/gear-tooth corners are ALWAYS snapped razor sharp!
function wrapIdx(i: number, n: number): number {
  return ((i % n) + n) % n;
}

function detectCornerIndices(
  pts: VectorPoint[],
  isClosed: boolean,
  sharpAngleDeg: number,
  winPx: number,
): number[] {
  const n = pts.length;
  if (n < 6) return [];

  // Cumulative arc length
  const stepLens = new Float32Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const j = isClosed ? (i + 1) % n : Math.min(n - 1, i + 1);
    const l = Math.hypot(pts[j].x - pts[i].x, pts[j].y - pts[i].y);
    stepLens[i] = l;
    total += l;
  }
  const avgStep = Math.max(0.25, total / n);
  // Clamp window strictly below n/2 so open & closed arcs NEVER wrap negative or cross over!
  const maxSafeWin = Math.max(2, Math.floor((n - 1) / 2));
  const win = Math.max(2, Math.min(12, Math.min(maxSafeWin, Math.round(winPx / avgStep))));
  if (win < 2 || (!isClosed && win * 2 >= n)) return [];

  const minTurnRad = (Math.max(28, Math.min(82, sharpAngleDeg)) * Math.PI) / 180;
  const maxDot = Math.cos(Math.PI - minTurnRad); // angle between v1 and v2 is (PI - turn)

  // Score = dot(unit(prev - curr), unit(next - curr)) — closer to +1 means sharper corner!
  const score = new Float32Array(n).fill(-2);
  const startIdx = isClosed ? 0 : win;
  const endIdx = isClosed ? n : n - win;

  for (let i = startIdx; i < endIdx; i++) {
    const prev = pts[isClosed ? wrapIdx(i - win, n) : i - win];
    const curr = pts[i];
    const next = pts[isClosed ? wrapIdx(i + win, n) : i + win];
    if (!prev || !curr || !next) continue;
    const v1x = prev.x - curr.x, v1y = prev.y - curr.y;
    const v2x = next.x - curr.x, v2y = next.y - curr.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1.5 || l2 < 1.5) continue;
    score[i] = (v1x * v2x + v1y * v2y) / (l1 * l2);
  }

  // Non-maximum suppression
  const minSep = Math.max(2, Math.min(maxSafeWin, Math.round(win * 0.85)));
  const corners: number[] = [];
  for (let i = startIdx; i < endIdx; i++) {
    if (score[i] <= maxDot) continue;
    let isMax = true;
    for (let k = -minSep; k <= minSep; k++) {
      if (k === 0) continue;
      const j = isClosed ? wrapIdx(i + k, n) : i + k;
      if (j < startIdx || j >= endIdx) continue;
      if (score[j] > score[i] || (score[j] === score[i] && j < i)) {
        isMax = false;
        break;
      }
    }
    if (isMax) corners.push(i);
  }
  return corners;
}

// Ramer-Douglas-Peucker simplification
function rdpSimplify(pts: VectorPoint[], eps: number): VectorPoint[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    if (last - first <= 1) continue;
    const a = pts[first], b = pts[last];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    let maxD = -1; let maxI = first;
    for (let i = first + 1; i < last; i++) {
      const p = pts[i];
      const d = len > 1e-6 ? Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len : Math.hypot(p.x - a.x, p.y - a.y);
      if (d > maxD) { maxD = d; maxI = i; }
    }
    if (maxD > eps) {
      keep[maxI] = 1;
      stack.push([first, maxI], [maxI, last]);
    }
  }
  const out: VectorPoint[] = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

// ---------------------------------------------------------------------------
// STAGE 5: Overshoot-Free Schneider Cubic Bézier Fitter + Straight-Line Snap
// ---------------------------------------------------------------------------
function sub(a: VectorPoint, b: VectorPoint): VectorPoint { return { x: a.x - b.x, y: a.y - b.y }; }
function add(a: VectorPoint, b: VectorPoint): VectorPoint { return { x: a.x + b.x, y: a.y + b.y }; }
function mul(a: VectorPoint, s: number): VectorPoint { return { x: a.x * s, y: a.y * s }; }
function dot(a: VectorPoint, b: VectorPoint): number { return a.x * b.x + a.y * b.y; }
function dist(a: VectorPoint, b: VectorPoint): number { return Math.hypot(a.x - b.x, a.y - b.y); }
function norm(a: VectorPoint): VectorPoint {
  const l = Math.hypot(a.x, a.y);
  return l > 1e-9 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
}

function evalBezier(c: [VectorPoint, VectorPoint, VectorPoint, VectorPoint], t: number): VectorPoint {
  const mt = 1 - t, mt2 = mt * mt, t2 = t * t;
  return {
    x: mt2 * mt * c[0].x + 3 * mt2 * t * c[1].x + 3 * mt * t2 * c[2].x + t2 * t * c[3].x,
    y: mt2 * mt * c[0].y + 3 * mt2 * t * c[1].y + 3 * mt * t2 * c[2].y + t2 * t * c[3].y,
  };
}
function evalBezierD1(c: [VectorPoint, VectorPoint, VectorPoint, VectorPoint], t: number): VectorPoint {
  const mt = 1 - t;
  return {
    x: 3 * mt * mt * (c[1].x - c[0].x) + 6 * mt * t * (c[2].x - c[1].x) + 3 * t * t * (c[3].x - c[2].x),
    y: 3 * mt * mt * (c[1].y - c[0].y) + 6 * mt * t * (c[2].y - c[1].y) + 3 * t * t * (c[3].y - c[2].y),
  };
}
function evalBezierD2(c: [VectorPoint, VectorPoint, VectorPoint, VectorPoint], t: number): VectorPoint {
  const mt = 1 - t;
  return {
    x: 6 * mt * (c[2].x - 2 * c[1].x + c[0].x) + 6 * t * (c[3].x - 2 * c[2].x + c[1].x),
    y: 6 * mt * (c[2].y - 2 * c[1].y + c[0].y) + 6 * t * (c[3].y - 2 * c[2].y + c[1].y),
  };
}

function chordLengthParam(pts: VectorPoint[], first: number, last: number): number[] {
  const u = [0];
  for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1] + dist(pts[i], pts[i - 1]));
  const total = u[u.length - 1] || 1;
  for (let i = 1; i < u.length; i++) u[i] /= total;
  return u;
}

function generateBezier(
  pts: VectorPoint[],
  first: number,
  last: number,
  uPrime: number[],
  tHat1: VectorPoint,
  tHat2: VectorPoint,
): [VectorPoint, VectorPoint, VectorPoint, VectorPoint] {
  const nPts = last - first + 1;
  const C = [[0, 0], [0, 0]];
  const X = [0, 0];
  const pFirst = pts[first], pLast = pts[last];

  for (let i = 0; i < nPts; i++) {
    const u = uPrime[i], mu = 1 - u;
    const b0 = mu * mu * mu, b1 = 3 * u * mu * mu, b2 = 3 * u * u * mu, b3 = u * u * u;
    const a0 = mul(tHat1, b1);
    const a1 = mul(tHat2, b2);
    C[0][0] += dot(a0, a0);
    C[0][1] += dot(a0, a1);
    C[1][0] = C[0][1];
    C[1][1] += dot(a1, a1);
    const tmp = sub(pts[first + i], add(mul(pFirst, b0 + b1), mul(pLast, b2 + b3)));
    X[0] += dot(a0, tmp);
    X[1] += dot(a1, tmp);
  }

  const det = C[0][0] * C[1][1] - C[1][0] * C[0][1];
  const segLen = dist(pLast, pFirst);
  const eps = 1e-6 * segLen;
  const maxHandle = segLen * 0.72; // STRICT anti-cusp / anti-overshoot bound!

  let alphaL = Math.abs(det) > 1e-9 ? (X[0] * C[1][1] - X[1] * C[0][1]) / det : 0;
  let alphaR = Math.abs(det) > 1e-9 ? (C[0][0] * X[1] - C[1][0] * X[0]) / det : 0;

  if (alphaL < eps || alphaR < eps || alphaL > maxHandle || alphaR > maxHandle || !Number.isFinite(alphaL) || !Number.isFinite(alphaR)) {
    const d = Math.min(maxHandle, segLen / 3);
    alphaL = d;
    alphaR = d;
  }

  return [pFirst, add(pFirst, mul(tHat1, alphaL)), add(pLast, mul(tHat2, alphaR)), pLast];
}

function maxBezierError(
  pts: VectorPoint[],
  first: number,
  last: number,
  bez: [VectorPoint, VectorPoint, VectorPoint, VectorPoint],
  u: number[],
): { maxDist: number; splitPoint: number } {
  let maxDist = 0;
  let splitPoint = Math.floor((first + last) / 2);
  for (let i = first + 1; i < last; i++) {
    const d = dist(evalBezier(bez, u[i - first]), pts[i]);
    if (d >= maxDist) { maxDist = d; splitPoint = i; }
  }
  return { maxDist, splitPoint };
}

function reparameterize(
  pts: VectorPoint[],
  first: number,
  last: number,
  u: number[],
  bez: [VectorPoint, VectorPoint, VectorPoint, VectorPoint],
): number[] {
  const out: number[] = [];
  for (let i = first; i <= last; i++) {
    const ui = u[i - first];
    const diff = sub(evalBezier(bez, ui), pts[i]);
    const q1 = evalBezierD1(bez, ui);
    const q2 = evalBezierD2(bez, ui);
    const den = dot(q1, q1) + dot(diff, q2);
    out.push(Math.max(0, Math.min(1, Math.abs(den) > 1e-9 ? ui - dot(diff, q1) / den : ui)));
  }
  return out;
}

function maxPointLineDist(pts: VectorPoint[], first: number, last: number): number {
  const a = pts[first], b = pts[last];
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  let mx = 0;
  for (let i = first + 1; i < last; i++) {
    const p = pts[i];
    const d = len > 1e-6 ? Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len : dist(p, a);
    if (d > mx) mx = d;
  }
  return mx;
}

function fitCubicRecursive(
  pts: VectorPoint[],
  first: number,
  last: number,
  tHat1: VectorPoint,
  tHat2: VectorPoint,
  errorTol: number,
  straightTol: number,
  out: PathSegment[],
  depth = 0,
): void {
  const nPts = last - first + 1;
  if (nPts <= 2) {
    if (nPts === 2 && dist(pts[first], pts[last]) > 1e-4) out.push({ type: 'L', p: pts[last] });
    return;
  }

  // Exact straight-line test FIRST so every straight edge becomes a crisp lineto!
  if (maxPointLineDist(pts, first, last) <= straightTol) {
    out.push({ type: 'L', p: pts[last] });
    return;
  }

  let u = chordLengthParam(pts, first, last);
  let bez = generateBezier(pts, first, last, u, tHat1, tHat2);
  let { maxDist, splitPoint } = maxBezierError(pts, first, last, bez, u);

  if (maxDist <= errorTol) {
    out.push({ type: 'C', p1: bez[1], p2: bez[2], p3: bez[3] });
    return;
  }

  if (maxDist < errorTol * 6 && depth < 10) {
    for (let i = 0; i < 4; i++) {
      u = reparameterize(pts, first, last, u, bez);
      bez = generateBezier(pts, first, last, u, tHat1, tHat2);
      const res = maxBezierError(pts, first, last, bez, u);
      maxDist = res.maxDist; splitPoint = res.splitPoint;
      if (maxDist <= errorTol) {
        out.push({ type: 'C', p1: bez[1], p2: bez[2], p3: bez[3] });
        return;
      }
    }
  }

  if (depth >= 12 || splitPoint <= first || splitPoint >= last) {
    out.push({ type: 'C', p1: bez[1], p2: bez[2], p3: bez[3] });
    return;
  }

  const tHatCenter = norm(sub(pts[splitPoint - 1], pts[splitPoint + 1]));
  fitCubicRecursive(pts, first, splitPoint, tHat1, tHatCenter, errorTol, straightTol, out, depth + 1);
  fitCubicRecursive(pts, splitPoint, last, mul(tHatCenter, -1), tHat2, errorTol, straightTol, out, depth + 1);
}

function fitArcSpan(span: VectorPoint[], errorTol: number, straightTol: number): PathSegment[] {
  if (span.length < 2) return [];
  if (maxPointLineDist(span, 0, span.length - 1) <= straightTol) {
    return [{ type: 'L', p: span[span.length - 1] }];
  }
  const simple = rdpSimplify(span, Math.min(0.32, Math.max(0.14, errorTol * 0.25)));
  if (simple.length <= 2) return [{ type: 'L', p: span[span.length - 1] }];
  if (maxPointLineDist(simple, 0, simple.length - 1) <= straightTol) {
    return [{ type: 'L', p: simple[simple.length - 1] }];
  }

  // Smooth tangent estimation using 1-to-2 point lookahead (prevents tilted handles!)
  const tHat1 = norm(sub(simple[1], simple[0]));
  const tHat2 = norm(sub(simple[simple.length - 2], simple[simple.length - 1]));
  const segs: PathSegment[] = [];
  fitCubicRecursive(simple, 0, simple.length - 1, tHat1, tHat2, errorTol, straightTol, segs);
  return segs;
}

/**
 * 3-Phase Vector Magic-Inspired Sub-Pixel Contour Energy Optimizer:
 *   Phase 0 — Staircase relaxation (gentle pull inside pixel cell bounds)
 *   Phase 1 — Sharp corner puncturing (corners pinned rigidly, spans straightened)
 *   Phase 2 — Curvature-fairing & tautness polish (silky curves + laser-straight lines)
 *
 * Balances:
 *   data fidelity (pull back toward original boundary within maxDrift)
 *   + fairness (Laplacian neighbor pull to eliminate pixel waves)
 */
function smoothEnergyPhase(
  cur: VectorPoint[],
  orig: VectorPoint[],
  isClosed: boolean,
  pinned: Uint8Array | null,
  iterations: number,
  smoothWeight: number,
  fidelityWeight: number,
  maxDrift: number,
): void {
  const n = cur.length;
  if (n < (isClosed ? 4 : 3) || iterations <= 0) return;
  const tmpX = new Float64Array(n);
  const tmpY = new Float64Array(n);
  const denom = 1 + smoothWeight + fidelityWeight;
  const invDenom = 1 / denom;

  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < n; i++) {
      if (!isClosed && (i === 0 || i === n - 1)) {
        tmpX[i] = orig[i].x;
        tmpY[i] = orig[i].y;
        continue;
      }
      if (pinned && pinned[i]) {
        tmpX[i] = orig[i].x;
        tmpY[i] = orig[i].y;
        continue;
      }
      const prev = cur[isClosed ? (i - 1 + n) % n : i - 1];
      const next = cur[isClosed ? (i + 1) % n : i + 1];
      const avgX = (prev.x + next.x) * 0.5;
      const avgY = (prev.y + next.y) * 0.5;
      let nx = (cur[i].x + smoothWeight * avgX + fidelityWeight * orig[i].x) * invDenom;
      let ny = (cur[i].y + smoothWeight * avgY + fidelityWeight * orig[i].y) * invDenom;

      const dx = nx - orig[i].x;
      const dy = ny - orig[i].y;
      const d = Math.hypot(dx, dy);
      if (d > maxDrift) {
        nx = orig[i].x + (dx / d) * maxDrift;
        ny = orig[i].y + (dy / d) * maxDrift;
      }
      tmpX[i] = nx;
      tmpY[i] = ny;
    }
    for (let i = 0; i < n; i++) {
      cur[i].x = tmpX[i];
      cur[i].y = tmpY[i];
    }
  }
}

function fitCanonicalArc(
  pts: VectorPoint[],
  isClosedLoop: boolean,
  settings: VectorizationSettings,
  coordScale: number,
  errorTol: number,
  straightTol: number,
): { start: VectorPoint; segs: PathSegment[] } {
  // On hard-edged non-AA artwork, allow stronger Phase-1 smoothing to melt 1px staircases into crisp curves!
  const sNorm = Math.max(0.15, Math.min(1, settings.contourSmoothness / 100));
  const maxDrift = settings.antiAliased ? 0.65 + sNorm * 0.25 : 1.05 + sNorm * 0.45;
  const sharpDeg = Math.max(28, Math.min(62, settings.cornerAngleThresholdDeg * 0.62));

  const orig = pts.map((p) => ({ x: p.x, y: p.y }));
  const phase0 = pts.map((p) => ({ x: p.x, y: p.y }));

  // PHASE 0: Remove pixel staircases softly while respecting cell fidelity
  smoothEnergyPhase(
    phase0,
    orig,
    isClosedLoop,
    null,
    Math.round(6 + sNorm * 8),
    0.75 + sNorm * 0.45,
    0.18,
    maxDrift * 0.82,
  );

  // Detect sharp geometric corners on the de-staircased curve (puncture corners!)
  const winPx = settings.antiAliased ? 5.2 : 6.4;
  const corners = settings.detectSharpCorners
    ? detectCornerIndices(phase0, isClosedLoop, sharpDeg, winPx)
    : [];

  const pinned = new Uint8Array(pts.length);
  for (const c of corners) pinned[c] = 1;

  // PHASE 1: Corner-anchored relaxation (edges straighten smoothly, corners stay needle-sharp!)
  const finalPts = pts.map((p) => ({ x: p.x, y: p.y }));
  smoothEnergyPhase(
    finalPts,
    orig,
    isClosedLoop,
    pinned,
    Math.round(10 + sNorm * 14),
    1.15 + sNorm * 0.85,
    0.12,
    maxDrift,
  );

  // PHASE 2: Fine curvature polish (gentle tautness keeping corners strictly locked!)
  smoothEnergyPhase(
    finalPts,
    orig,
    isClosedLoop,
    pinned,
    Math.round(6 + sNorm * 8),
    0.6 + sNorm * 0.5,
    0.05,
    maxDrift * 1.08,
  );

  const scalePt = (p: VectorPoint): VectorPoint => ({ x: p.x * coordScale, y: p.y * coordScale });
  const scaled = coordScale === 1 ? finalPts : finalPts.map(scalePt);
  const sErr = errorTol * coordScale;
  const sStraight = straightTol * coordScale;

  if (isClosedLoop) {
    const anchors = corners.length >= 2 ? corners : corners.length === 1 ? [corners[0], (corners[0] + Math.floor(scaled.length / 2)) % scaled.length] : [0, Math.floor(scaled.length / 2)];
    anchors.sort((a, b) => a - b);
    const startPt = scaled[anchors[0]];
    const segs: PathSegment[] = [];
    for (let ai = 0; ai < anchors.length; ai++) {
      const a = anchors[ai];
      const b = anchors[(ai + 1) % anchors.length];
      const span: VectorPoint[] = [];
      let idx = a;
      let guard = 0;
      while (guard++ <= scaled.length) {
        span.push(scaled[idx]);
        if (idx === b && span.length > 1) break;
        idx = (idx + 1) % scaled.length;
      }
      segs.push(...fitArcSpan(span, sErr, sStraight));
    }
    return { start: startPt, segs };
  } else {
    const splits = [0, ...corners.filter((c) => c > 0 && c < scaled.length - 1), scaled.length - 1];
    const startPt = scaled[0];
    const segs: PathSegment[] = [];
    for (let si = 0; si < splits.length - 1; si++) {
      const span = scaled.slice(splits[si], splits[si + 1] + 1);
      segs.push(...fitArcSpan(span, sErr, sStraight));
    }
    return { start: startPt, segs };
  }
}

function buildSharedTopologicalArcs(
  regionMap: Int32Array,
  width: number,
  height: number,
): { arcs: SharedArc[]; regionArcRefs: Map<number, Array<{ arcId: number; forward: boolean }>> } {
  const stride = width + 1;
  // Build undirected edge map so every grid edge separating (ridA, ridB) is stored ONCE
  const dirEdges: RawDirEdge[] = [];
  const edgeUsed = new Uint8Array(0);
  void edgeUsed;

  const pushEdge = (x1: number, y1: number, x2: number, y2: number, rightRid: number, leftRid: number) => {
    if (rightRid === leftRid) return;
    dirEdges.push({ u: vKey(x1, y1, stride), v: vKey(x2, y2, stride), rightRid, leftRid });
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rid = regionMap[y * width + x];
      const top = y > 0 ? regionMap[(y - 1) * width + x] : -1;
      const right = x < width - 1 ? regionMap[y * width + x + 1] : -1;
      const bot = y < height - 1 ? regionMap[(y + 1) * width + x] : -1;
      const left = x > 0 ? regionMap[y * width + x - 1] : -1;

      // Only emit each interior edge ONCE (keep region with LARGER rid on right, or non-negative rid on right for exterior)
      if (rid >= 0) {
        if (top < rid) pushEdge(x, y, x + 1, y, rid, top);
        if (right < rid) pushEdge(x + 1, y, x + 1, y + 1, rid, right);
        if (bot < rid) pushEdge(x + 1, y + 1, x, y + 1, rid, bot);
        if (left < rid) pushEdge(x, y + 1, x, y, rid, left);
      }
    }
  }

  // Build vertex adjacency list of incident edge indices
  const adj = new Map<number, number[]>();
  const addAdj = (v: number, ei: number) => {
    let arr = adj.get(v);
    if (!arr) { arr = []; adj.set(v, arr); }
    arr.push(ei);
  };
  for (let i = 0; i < dirEdges.length; i++) {
    addAdj(dirEdges[i].u, i);
    addAdj(dirEdges[i].v, i);
  }

  const visited = new Uint8Array(dirEdges.length);
  const arcs: SharedArc[] = [];
  const regionArcRefs = new Map<number, Array<{ arcId: number; forward: boolean }>>();
  const addRef = (rid: number, arcId: number, forward: boolean) => {
    if (rid < 0) return;
    let list = regionArcRefs.get(rid);
    if (!list) { list = []; regionArcRefs.set(rid, list); }
    list.push({ arcId, forward });
  };

  // Helper: check if two directed edges share the exact same ordered (rightRid, leftRid) pair
  const pairKey = (r: number, l: number) => (r < l ? `${r}:${l}` : `${l}:${r}`);

  const traceArcFromEdge = (startEdgeIdx: number, startVertex: number): void => {
    const e0 = dirEdges[startEdgeIdx];
    const pk = pairKey(e0.rightRid, e0.leftRid);
    const forward0 = e0.u === startVertex;
    const rightRid = forward0 ? e0.rightRid : e0.leftRid;
    const leftRid = forward0 ? e0.leftRid : e0.rightRid;

    const pts: VectorPoint[] = [vFromKey(startVertex, stride)];
    let curV = forward0 ? e0.v : e0.u;
    visited[startEdgeIdx] = 1;
    pts.push(vFromKey(curV, stride));

    let guard = 0;
    const maxSteps = dirEdges.length + 4;
    while (guard++ < maxSteps) {
      if (curV === startVertex) break;
      const inc = adj.get(curV) || [];
      if (inc.length !== 2) break; // junction vertex (degree >= 3) — MUST stop arc here!
      const nextEi = inc.find((ei) => !visited[ei] && pairKey(dirEdges[ei].rightRid, dirEdges[ei].leftRid) === pk);
      if (nextEi === undefined) break;
      visited[nextEi] = 1;
      const ne = dirEdges[nextEi];
      curV = ne.u === curV ? ne.v : ne.u;
      pts.push(vFromKey(curV, stride));
    }

    const isClosedLoop = curV === startVertex;
    if (isClosedLoop && pts.length > 1) pts.pop(); // don't duplicate start vertex on closed loop

    const arcId = arcs.length;
    arcs.push({
      id: arcId,
      points: pts,
      isClosedLoop,
      startV: startVertex,
      endV: curV,
      rightRid,
      leftRid,
      fitted: [],
      fittedStart: pts[0],
    });
    addRef(rightRid, arcId, true);
    addRef(leftRid, arcId, false);
  };

  // Pass 1: Trace open arcs starting from junction vertices (degree !== 2)
  for (const [v, inc] of adj.entries()) {
    if (inc.length === 2) continue;
    for (const ei of inc) {
      if (!visited[ei]) traceArcFromEdge(ei, v);
    }
  }
  // Pass 2: Trace remaining isolated closed loops (all vertices degree === 2)
  for (let i = 0; i < dirEdges.length; i++) {
    if (!visited[i]) traceArcFromEdge(i, dirEdges[i].u);
  }

  return { arcs, regionArcRefs };
}

function isDegenerateSubpath(sp: VectorSubpath): boolean {
  if (sp.segments.length === 0) return true;
  let minX = sp.start.x, maxX = sp.start.x, minY = sp.start.y, maxY = sp.start.y;
  let hasCurve = false;
  let area2 = 0;
  let prev = sp.start;
  for (const s of sp.segments) {
    if (s.type === 'C') {
      hasCurve = true;
      for (const p of [s.p1, s.p2, s.p3]) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      area2 += prev.x * s.p3.y - s.p3.x * prev.y;
      prev = s.p3;
    } else {
      const pt = s.p;
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
      area2 += prev.x * pt.y - pt.x * prev.y;
      prev = pt;
    }
  }
  if (maxX - minX < 0.6 || maxY - minY < 0.6) return true;
  // Never discard curved loops (e.g. smooth 2-cubic circles/ovals) by chord-only polygon area!
  if (hasCurve) return false;
  return sp.segments.length < 3 || Math.abs(area2) * 0.5 < 1.0;
}

function mergeCollinearSegments(start: VectorPoint, segs: PathSegment[], tol = 0.25): PathSegment[] {
  if (segs.length < 2) return segs;
  const out: PathSegment[] = [];
  let prevStart = start;
  for (const s of segs) {
    const prev = out[out.length - 1];
    if (prev && prev.type === 'L' && s.type === 'L') {
      const a = prevStart;
      const b = prev.p;
      const c = s.p;
      const dx = c.x - a.x, dy = c.y - a.y;
      const len = Math.hypot(dx, dy);
      const d = len > 1e-6 ? Math.abs(dy * b.x - dx * b.y + c.x * a.y - c.y * a.x) / len : 0;
      if (d <= tol) {
        out[out.length - 1] = { type: 'L', p: c };
        continue;
      }
    }
    if (prev) prevStart = prev.type === 'C' ? prev.p3 : prev.p;
    out.push(s);
  }
  return out;
}

function assembleRegionSubpaths(
  arcs: SharedArc[],
  refs: Array<{ arcId: number; forward: boolean }>,
): VectorSubpath[] {
  const used = new Uint8Array(refs.length);
  const subpaths: VectorSubpath[] = [];

  for (let i = 0; i < refs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const firstRef = refs[i];
    const firstArc = arcs[firstRef.arcId];

    if (firstArc.isClosedLoop) {
      if (firstRef.forward) {
        const merged = mergeCollinearSegments(firstArc.fittedStart, firstArc.fitted);
        const sp: VectorSubpath = { start: firstArc.fittedStart, segments: merged, closed: true };
        if (!isDegenerateSubpath(sp)) subpaths.push(sp);
      } else {
        const rev = reverseSegments(firstArc.fittedStart, firstArc.fitted);
        const merged = mergeCollinearSegments(rev.start, rev.segs);
        const sp: VectorSubpath = { start: rev.start, segments: merged, closed: true };
        if (!isDegenerateSubpath(sp)) subpaths.push(sp);
      }
      continue;
    }

    // Chain open arcs end-to-end into a closed loop
    const startV = firstRef.forward ? firstArc.startV : firstArc.endV;
    let curV = firstRef.forward ? firstArc.endV : firstArc.startV;
    const firstPart = firstRef.forward
      ? { start: firstArc.fittedStart, segs: firstArc.fitted }
      : reverseSegments(firstArc.fittedStart, firstArc.fitted);

    const loopStart = firstPart.start;
    const segs: PathSegment[] = [...firstPart.segs];

    let guard = 0;
    while (curV !== startV && guard++ < refs.length + 2) {
      let foundIdx = -1;
      for (let j = 0; j < refs.length; j++) {
        if (used[j]) continue;
        const cand = refs[j];
        const ca = arcs[cand.arcId];
        if (ca.isClosedLoop) continue;
        const cs = cand.forward ? ca.startV : ca.endV;
        if (cs === curV) {
          foundIdx = j;
          break;
        }
      }
      if (foundIdx < 0) break;
      used[foundIdx] = 1;
      const nr = refs[foundIdx];
      const na = arcs[nr.arcId];
      const part = nr.forward
        ? { start: na.fittedStart, segs: na.fitted }
        : reverseSegments(na.fittedStart, na.fitted);
      segs.push(...part.segs);
      curV = nr.forward ? na.endV : na.startV;
    }

    const merged = mergeCollinearSegments(loopStart, segs);
    const sp: VectorSubpath = { start: loopStart, segments: merged, closed: true };
    if (!isDegenerateSubpath(sp)) subpaths.push(sp);
  }

  return subpaths;
}

// ---------------------------------------------------------------------------
// PUBLIC ENTRY: Professional Vector Magic-Grade Shared-Boundary Vectorizer
// ---------------------------------------------------------------------------
export async function vectorizeImage(
  filePath: string,
  settings: VectorizationSettings,
  onStage?: (stage: string, progress: number) => void,
): Promise<VectorDocument> {
  onStage?.('Preprocessing', 22);

  const meta = await sharp(filePath).metadata();
  const origW = meta.width ?? 256;
  const origH = meta.height ?? 256;

  // Compute trace resolution based on Ultra Quality / 4K / 8K Native + Smart Auto-Upscale!
  const maxOrig = Math.max(origW, origH);
  const resMode = settings.traceResolution ?? 'ultra-4k';
  const maxAllowedDim =
    resMode === 'native' ? 8192 : resMode === 'ultra-4k' ? 3840 : resMode === '2560' ? 2560 : 1920;

  let traceScale = 1; // <1 means super-sampled upscale; >1 means downsampled
  let didUpscale = false;
  if (settings.autoUpscale === '4x') {
    traceScale = maxOrig * 4 > 4096 ? maxOrig / 4096 : 0.25;
    didUpscale = traceScale < 1;
  } else if (settings.autoUpscale === '2x') {
    traceScale = maxOrig * 2 > 4096 ? maxOrig / 4096 : 0.5;
    didUpscale = traceScale < 1;
  } else if (settings.autoUpscale === 'auto') {
    // Only super-sample anti-aliased artwork (never bloat hard-edged aliased 1px staircases into 4px blocks!)
    if (settings.antiAliased && maxOrig <= 350) {
      traceScale = 0.25; // Auto 4x super-sampling for tiny anti-aliased logos/icons
      didUpscale = true;
    } else if (settings.antiAliased && maxOrig <= 750) {
      traceScale = 0.5; // Auto 2x super-sampling for medium/low-res artwork
      didUpscale = true;
    } else if (maxOrig > maxAllowedDim) {
      traceScale = maxOrig / maxAllowedDim;
    }
  } else if (maxOrig > maxAllowedDim) {
    traceScale = maxOrig / maxAllowedDim;
  }

  const width = Math.max(1, Math.round(origW / traceScale));
  const height = Math.max(1, Math.round(origH / traceScale));

  // Flatten alpha onto target background BEFORE resize/sharpen so transparent borders NEVER ring or bleed color!
  const flattenRgb: RGB =
    settings.flattenMode === 'custom' ? hexToRgb(settings.flattenCustomColor) : { r: 255, g: 255, b: 255 };

  let pipeline = sharp(filePath);
  if (settings.flattenMode !== 'transparent') {
    pipeline = pipeline.flatten({ background: flattenRgb });
  }
  pipeline = pipeline.resize(width, height, {
    fit: 'fill',
    kernel: 'lanczos3',
  });
  // Gentle ringing-free edge sharpen ONLY when explicitly non-zero and NOT causing halo on flat icons
  const sharpenStrength = settings.edgeSharpen ?? 0;
  if (sharpenStrength > 0 && !didUpscale) {
    const sigma = 0.45 + (sharpenStrength / 100) * 0.45;
    pipeline = pipeline.sharpen({ sigma, m1: 0.4, m2: 1.0 });
  }

  const { data } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  const n = width * height;
  let rgb: Uint8Array = new Uint8Array(n * 3);
  const alphaMask = new Uint8Array(n);

  let satSum = 0;
  let opaqueN = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const ro = i * 3;
    const a = data[o + 3];
    if (settings.flattenMode === 'transparent') {
      if (a < 24) { alphaMask[i] = 0; rgb[ro] = 0; rgb[ro + 1] = 0; rgb[ro + 2] = 0; }
      else { alphaMask[i] = 1; rgb[ro] = data[o]; rgb[ro + 1] = data[o + 1]; rgb[ro + 2] = data[o + 2]; }
    } else {
      alphaMask[i] = 1;
      const af = a / 255;
      rgb[ro] = Math.round(data[o] * af + flattenRgb.r * (1 - af));
      rgb[ro + 1] = Math.round(data[o + 1] * af + flattenRgb.g * (1 - af));
      rgb[ro + 2] = Math.round(data[o + 2] * af + flattenRgb.b * (1 - af));
    }
    if (alphaMask[i] && i % 7 === 0) {
      const mx = Math.max(rgb[ro], rgb[ro + 1], rgb[ro + 2]);
      const mn = Math.min(rgb[ro], rgb[ro + 1], rgb[ro + 2]);
      satSum += mx - mn;
      opaqueN++;
    }
  }

  // Adaptive Crisp Line-Art / Monochrome Ink Detection (zero blurry gray halos, pure #000000!)
  const avgSat = opaqueN > 0 ? satSum / opaqueN : 0;
  const isMonoLineArt = Boolean(settings.lineArtBoost) && avgSat < 10;

  if (settings.noiseReduction > 0 && !isMonoLineArt) {
    rgb = bilateralFilter(rgb, alphaMask, width, height, settings.noiseReduction);
  }

  onStage?.('Tracing', 40);
  let palette: RGB[];
  let labels: Int32Array;

  if (isMonoLineArt) {
    // Otsu-inspired ink threshold preserves ultra-thin continuous black strokes on pure white!
    const hist = new Uint32Array(256);
    let total = 0;
    for (let i = 0; i < n; i++) {
      if (alphaMask[i] === 0) continue;
      const o = i * 3;
      const lum = Math.min(255, Math.max(0, Math.round(0.299 * rgb[o] + 0.587 * rgb[o + 1] + 0.114 * rgb[o + 2])));
      hist[lum]++;
      total++;
    }
    let sumAll = 0;
    for (let t = 0; t < 256; t++) sumAll += t * hist[t];
    let sumB = 0, wB = 0, bestVar = -1, otsu = 160;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sumAll - sumB) / wF;
      const v = wB * wF * (mB - mF) * (mB - mF);
      if (v > bestVar) { bestVar = v; otsu = t; }
    }
    // Bias slightly upward so thin anti-aliased gray strokes never break into dashes!
    const thresh = Math.min(220, Math.max(90, otsu + 18));
    palette = [{ r: 255, g: 255, b: 255 }, { r: 0, g: 0, b: 0 }];
    labels = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      if (alphaMask[i] === 0) continue;
      const o = i * 3;
      const lum = 0.299 * rgb[o] + 0.587 * rgb[o + 1] + 0.114 * rgb[o + 2];
      labels[i] = lum < thresh ? 1 : 0;
    }
  } else {
    const grad = computeEdgeGradient(rgb, alphaMask, width, height);
    palette = discoverPalette(rgb, alphaMask, grad, width, height, settings);
    labels = segmentPixels(rgb, alphaMask, grad, palette, width, height, settings);
  }

  let backgroundRemovedHex: string | null = null;
  if (settings.removeBackground) {
    backgroundRemovedHex = removeBorderBackground(labels, palette, width, height, settings.backgroundTolerance);
  }

  // Tight color-clean anti-aliasing fringe rejection (removes purple/gray halos on black borders!)
  const minSpeckleBase = Math.max(settings.minSpeckleArea, settings.antiAliased ? 18 : 6);
  const effectiveMinSpeckle = Math.max(3, Math.round(minSpeckleBase / (traceScale * traceScale)));
  const { regionMap, regionColorIdx, regionArea, specklesRemoved } = removeSpecklesAndRelabel(
    labels,
    width,
    height,
    effectiveMinSpeckle,
  );

  const paletteCounts = new Array<number>(palette.length).fill(0);
  for (let i = 0; i < regionColorIdx.length; i++) paletteCounts[regionColorIdx[i]] += regionArea[i];

  onStage?.('Tracing', 56);
  // Build shared topological boundary arcs (every seam between two colors is ONE curve!)
  const { arcs, regionArcRefs } = buildSharedTopologicalArcs(regionMap, width, height);

  onStage?.('Optimizing', 70);
  // Tight error tolerances preserve crisp gear-tooth corners and clean straight edges
  const baseErr = Math.max(
    settings.antiAliased ? 0.30 : 0.45,
    Math.min(2.6, settings.bezierErrorTolerance * 1.1 + (settings.nodeReduction / 100) * 0.42),
  );
  const straightTol = Math.max(settings.antiAliased ? 0.28 : 0.45, Math.min(1.25, baseErr * 0.78));

  for (const arc of arcs) {
    const { start, segs } = fitCanonicalArc(arc.points, arc.isClosedLoop, settings, traceScale, baseErr, straightTol);
    arc.fittedStart = start;
    arc.fitted = segs;
  }

  const shapes: VectorShape[] = [];
  for (const [rid, refs] of regionArcRefs.entries()) {
    const colorIdx = regionColorIdx[rid];
    const pal = palette[colorIdx];
    const subpaths = assembleRegionSubpaths(arcs, refs);
    if (subpaths.length > 0) {
      shapes.push({
        id: rid,
        colorHex: rgbToHex(pal.r, pal.g, pal.b),
        r: pal.r,
        g: pal.g,
        b: pal.b,
        area: regionArea[rid] * traceScale * traceScale,
        subpaths,
      });
    }
  }

  if (settings.stackMode === 'stacked') {
    shapes.sort((a, b) => b.area - a.area);
  } else if (settings.groupByColor) {
    shapes.sort((a, b) => {
      const ca = paletteCounts[regionColorIdx[a.id]] ?? 0;
      const cb = paletteCounts[regionColorIdx[b.id]] ?? 0;
      return cb - ca || a.colorHex.localeCompare(b.colorHex);
    });
  }

  return {
    width: origW,
    height: origH,
    shapes,
    palette: palette
      .map((p, idx) => ({ hex: rgbToHex(p.r, p.g, p.b), r: p.r, g: p.g, b: p.b, pixelCount: paletteCounts[idx] }))
      .filter((p) => p.pixelCount > 0)
      .sort((a, b) => b.pixelCount - a.pixelCount),
    backgroundRemovedHex,
    specklesRemoved,
  };
}
