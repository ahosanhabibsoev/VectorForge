import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import type { EpsProfile, PreflightCheckItem, PreflightReport } from '../shared/types.js';

const execFileAsync = promisify(execFile);

let cachedGsPath: string | null | undefined;
let cachedGsVersion: string | null = null;

export function findGhostscriptPath(): string | null {
  if (cachedGsPath !== undefined) return cachedGsPath;
  const candidates: string[] = [];

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const gsBases = [
      localAppData ? path.join(localAppData, 'Programs', 'gs') : '',
      path.join(programFiles, 'gs'),
    ].filter(Boolean);

    // Check installed Ghostscript versions (newest first)
    for (const base of gsBases) {
      if (existsSync(base)) {
        try {
          const versions = readdirSync(base)
            .filter((name) => /^gs/i.test(name))
            .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
          for (const ver of versions) {
            candidates.push(path.join(base, ver, 'bin', 'gswin64c.exe'));
            candidates.push(path.join(base, ver, 'bin', 'gswin32c.exe'));
          }
        } catch {
          // ignore
        }
      }
    }

    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      if (dir) {
        candidates.push(path.join(dir, 'gswin64c.exe'));
        candidates.push(path.join(dir, 'gswin32c.exe'));
      }
    }
  } else {
    candidates.push('/opt/homebrew/bin/gs', '/usr/local/bin/gs', '/usr/bin/gs', '/bin/gs');
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      if (dir) candidates.push(path.join(dir, 'gs'));
    }
  }

  for (const c of candidates) {
    if (c && existsSync(c)) {
      cachedGsPath = c;
      return c;
    }
  }
  cachedGsPath = null;
  return null;
}

export async function getGhostscriptVersion(): Promise<string | null> {
  if (cachedGsVersion) return cachedGsVersion;
  const gs = findGhostscriptPath();
  if (!gs) return null;
  try {
    const { stdout } = await execFileAsync(gs, ['--version'], { timeout: 10000 });
    cachedGsVersion = stdout.trim();
    return cachedGsVersion;
  } catch {
    return null;
  }
}

const RASTER_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'colorimage', regex: /\bcolorimage\b/ },
  { name: 'imagemask', regex: /\bimagemask\b/ },
  { name: 'image', regex: /(^|[\s\r\n])image([\s\r\n]|$)/ },
  { name: 'DCTDecode', regex: /\/DCTDecode\b/ },
  { name: 'FlateDecode-Image', regex: /\/Subtype\s*\/Image\b/ },
  { name: 'JPXDecode', regex: /\/JPXDecode\b/ },
  { name: 'CCITTFaxDecode', regex: /\/CCITTFaxDecode\b/ },
];

const TRANSPARENCY_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'pdfmark-transparency', regex: /\/CA\s+0?\.\d+|\/ca\s+0?\.\d+/ },
  { name: 'BM-blendmode', regex: /\/BM\s*\/\w+/ },
  { name: 'SMask', regex: /\/SMask\b/ },
];

export function scanEpsContent(epsText: string): {
  hasHeader: boolean;
  boundingBox: [number, number, number, number] | null;
  rasterOperatorsFound: string[];
  transparencyOpsFound: string[];
  hasShowpage: boolean;
  hasEof: boolean;
} {
  const hasHeader = /^%!PS-Adobe-3\.0\s+EPSF-3\.0/m.test(epsText);
  const bbMatch = epsText.match(/%%BoundingBox:\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)/);
  const boundingBox: [number, number, number, number] | null = bbMatch
    ? [Number(bbMatch[1]), Number(bbMatch[2]), Number(bbMatch[3]), Number(bbMatch[4])]
    : null;

  // Ignore comment lines so they don't trigger false positives
  const codeOnly = epsText
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('%'))
    .join('\n');

  const rasterOperatorsFound: string[] = [];
  for (const pat of RASTER_PATTERNS) {
    if (pat.regex.test(codeOnly)) rasterOperatorsFound.push(pat.name);
  }
  const transparencyOpsFound: string[] = [];
  for (const pat of TRANSPARENCY_PATTERNS) {
    if (pat.regex.test(codeOnly)) transparencyOpsFound.push(pat.name);
  }

  return {
    hasHeader,
    boundingBox,
    rasterOperatorsFound,
    transparencyOpsFound,
    hasShowpage: /\bshowpage\b/.test(codeOnly),
    hasEof: /^%%EOF/m.test(epsText),
  };
}

export async function renderEpsPreview(
  epsPath: string,
  previewPngPath: string,
  boundingBox: [number, number, number, number] | null,
): Promise<{ ok: boolean; error?: string }> {
  const gs = findGhostscriptPath();
  if (!gs) return { ok: false, error: 'Ghostscript not found' };
  const w = boundingBox ? Math.max(10, boundingBox[2] - boundingBox[0]) : 512;
  const h = boundingBox ? Math.max(10, boundingBox[3] - boundingBox[1]) : 512;
  const maxDim = Math.max(w, h);
  const targetMaxPx = 640;
  const dpi = Math.max(36, Math.min(288, Math.round((targetMaxPx / maxDim) * 72)));

  try {
    await execFileAsync(
      gs,
      [
        '-dSAFER',
        '-dBATCH',
        '-dNOPAUSE',
        '-dEPSCrop',
        '-sDEVICE=png16m',
        `-r${dpi}`,
        '-dGraphicsAlphaBits=4',
        '-dTextAlphaBits=4',
        `-sOutputFile=${previewPngPath}`,
        epsPath,
      ],
      { timeout: 30000, windowsHide: true },
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function computeRenderingSimilarity(
  originalPath: string,
  renderedPreviewPath: string,
): Promise<{ rmse: number; similarityScore: number } | null> {
  try {
    const size = 160;
    const [orig, rend] = await Promise.all([
      sharp(originalPath)
        .flatten({ background: { r: 255, g: 255, b: 255 } })
        .resize(size, size, { fit: 'fill' })
        .raw()
        .toBuffer(),
      sharp(renderedPreviewPath)
        .flatten({ background: { r: 255, g: 255, b: 255 } })
        .resize(size, size, { fit: 'fill' })
        .raw()
        .toBuffer(),
    ]);
    if (orig.length !== rend.length || orig.length === 0) return null;
    let sq = 0;
    for (let i = 0; i < orig.length; i++) {
      const d = orig[i] - rend[i];
      sq += d * d;
    }
    const rmse = Math.sqrt(sq / orig.length);
    const similarityScore = Math.max(0, Math.min(100, (1 - rmse / 255) * 100));
    return { rmse: Number(rmse.toFixed(2)), similarityScore: Number(similarityScore.toFixed(1)) };
  } catch {
    return null;
  }
}

export async function runEpsPreflight(params: {
  epsPath: string;
  previewPngPath: string;
  profile: EpsProfile;
  pathCount: number;
  nodeCount: number;
  isPhotoWarning?: string;
}): Promise<PreflightReport> {
  const { epsPath, previewPngPath, profile, pathCount, nodeCount, isPhotoWarning } = params;
  const checks: PreflightCheckItem[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  const stat = await fs.stat(epsPath);
  const epsText = await fs.readFile(epsPath, 'utf8');
  const scan = scanEpsContent(epsText);
  const gsVersion = await getGhostscriptVersion();
  const ghostscriptAvailable = Boolean(gsVersion);

  const w = scan.boundingBox ? scan.boundingBox[2] - scan.boundingBox[0] : 0;
  const h = scan.boundingBox ? scan.boundingBox[3] - scan.boundingBox[1] : 0;
  const area = w * h;

  if (scan.hasHeader && scan.hasEof) {
    checks.push({
      code: 'EPS_HEADER',
      label: 'EPSF-3.0 Header & EOF',
      status: 'pass',
      detail: 'Valid %!PS-Adobe-3.0 EPSF-3.0 structure and %%EOF trailer.',
    });
  } else {
    const msg = 'Missing standard EPSF-3.0 header or %%EOF trailer.';
    errors.push(msg);
    checks.push({ code: 'EPS_HEADER', label: 'EPSF-3.0 Header & EOF', status: 'fail', detail: msg });
  }

  if (scan.boundingBox && w > 0 && h > 0) {
    checks.push({
      code: 'BBOX',
      label: 'Artboard / BoundingBox',
      status: 'pass',
      detail: `BoundingBox: ${scan.boundingBox.join(' ')} (${w} x ${h} pt, area ${area.toLocaleString()} pt²)`,
    });
  } else {
    const msg = 'Invalid or zero-size %%BoundingBox.';
    errors.push(msg);
    checks.push({ code: 'BBOX', label: 'Artboard / BoundingBox', status: 'fail', detail: msg });
  }

  const hasEmbeddedRaster = scan.rasterOperatorsFound.length > 0;
  if (!hasEmbeddedRaster) {
    checks.push({
      code: 'NO_RASTER',
      label: 'Pure Vector (No Embedded Raster)',
      status: 'pass',
      detail: 'Zero raster image operators detected.',
    });
  } else {
    const msg = `Embedded raster operators found: ${scan.rasterOperatorsFound.join(', ')}`;
    errors.push(msg);
    checks.push({ code: 'NO_RASTER', label: 'Pure Vector (No Embedded Raster)', status: 'fail', detail: msg });
  }

  const hasTransparencyOps = scan.transparencyOpsFound.length > 0;
  if (!hasTransparencyOps) {
    checks.push({
      code: 'NO_TRANSPARENCY',
      label: 'No Unsupported Transparency',
      status: 'pass',
      detail: 'Flat opaque PostScript fills only.',
    });
  } else {
    const msg = `Unsupported transparency operators found: ${scan.transparencyOpsFound.join(', ')}`;
    warnings.push(msg);
    checks.push({ code: 'NO_TRANSPARENCY', label: 'No Unsupported Transparency', status: 'warn', detail: msg });
  }

  const hasBadCoords = /\b(NaN|Infinity|-Infinity|undefined|null)\b/.test(epsText);
  if (!hasBadCoords) {
    checks.push({
      code: 'COORD_SANITY',
      label: 'Coordinate Integrity',
      status: 'pass',
      detail: 'All PostScript path coordinates are finite numeric values.',
    });
  } else {
    const msg = 'Corrupt non-numeric coordinates (NaN/Infinity/null) detected in EPS.';
    errors.push(msg);
    checks.push({ code: 'COORD_SANITY', label: 'Coordinate Integrity', status: 'fail', detail: msg });
  }

  const maxBytes = 45 * 1024 * 1024;
  if (stat.size <= maxBytes && stat.size > 100) {
    checks.push({
      code: 'FILE_SIZE',
      label: 'EPS File Size',
      status: 'pass',
      detail: `${(stat.size / 1024).toFixed(1)} KB (limit 45 MB).`,
    });
  } else if (stat.size > maxBytes) {
    const msg = `EPS exceeds 45 MB Adobe Stock limit (${(stat.size / (1024 * 1024)).toFixed(1)} MB).`;
    errors.push(msg);
    checks.push({ code: 'FILE_SIZE', label: 'EPS File Size', status: 'fail', detail: msg });
  } else {
    const msg = 'EPS file appears unexpectedly empty.';
    errors.push(msg);
    checks.push({ code: 'FILE_SIZE', label: 'EPS File Size', status: 'fail', detail: msg });
  }

  if (profile === 'adobe-stock-standalone') {
    if (area < 150000) {
      const msg = `Small artboard (${w}×${h} pt = ${(area / 1000).toFixed(0)}k pt²). Consider increasing Artboard Scale for Adobe Stock (typical >= 4 MP / 1500×1000+ pt or 15 MP artboard).`;
      warnings.push(msg);
      checks.push({ code: 'ARTBOARD_SIZE', label: 'Adobe Stock Artboard Size', status: 'warn', detail: msg });
    } else {
      checks.push({
        code: 'ARTBOARD_SIZE',
        label: 'Adobe Stock Artboard Size',
        status: 'pass',
        detail: `${w}×${h} pt (${(area / 1000).toFixed(0)}k pt²).`,
      });
    }
  } else if (profile === 'adobe-stock-icon-sheet') {
    checks.push({
      code: 'ARTBOARD_SIZE',
      label: 'Icon Sheet Artboard Profile',
      status: area >= 200000 ? 'pass' : 'warn',
      detail:
        area >= 200000
          ? `Icon sheet artboard ${w}×${h} pt looks good for grouped objects.`
          : `Compact icon sheet (${w}×${h} pt). Consider higher margin/spacing or larger artboard.`,
    });
  }

  const nodeWarnThreshold = profile === 'adobe-stock-icon-sheet' ? 85000 : 35000;
  if (pathCount === 0) {
    const msg = 'EPS contains zero vector paths.';
    errors.push(msg);
    checks.push({ code: 'GEOMETRY', label: 'Vector Path Geometry', status: 'fail', detail: msg });
  } else if (nodeCount > nodeWarnThreshold) {
    const msg = `High node count (${nodeCount.toLocaleString()} nodes across ${pathCount} paths). Consider higher Bézier tolerance / node reduction.`;
    warnings.push(msg);
    checks.push({ code: 'GEOMETRY', label: 'Vector Path Geometry', status: 'warn', detail: msg });
  } else {
    checks.push({
      code: 'GEOMETRY',
      label: 'Vector Path Geometry',
      status: 'pass',
      detail: `${pathCount.toLocaleString()} shapes, ${nodeCount.toLocaleString()} nodes.`,
    });
  }

  if (isPhotoWarning) {
    warnings.push(isPhotoWarning);
    checks.push({ code: 'PHOTO_WARNING', label: 'Asset Suitability Advisory', status: 'warn', detail: isPhotoWarning });
  }

  let epsSyntaxValid = scan.hasHeader && scan.hasEof;
  let renderedPreviewPath: string | null = null;
  if (ghostscriptAvailable) {
    const gsRes = await renderEpsPreview(epsPath, previewPngPath, scan.boundingBox);
    if (gsRes.ok) {
      epsSyntaxValid = true;
      renderedPreviewPath = previewPngPath;
      checks.push({
        code: 'GHOSTSCRIPT_RENDER',
        label: `Ghostscript ${gsVersion} Validation`,
        status: 'pass',
        detail: 'EPS parsed and rendered cleanly with zero PostScript errors.',
      });
    } else {
      epsSyntaxValid = false;
      const msg = `Ghostscript failed to render EPS: ${gsRes.error}`;
      errors.push(msg);
      checks.push({
        code: 'GHOSTSCRIPT_RENDER',
        label: `Ghostscript ${gsVersion} Validation`,
        status: 'fail',
        detail: msg,
      });
    }
  } else {
    warnings.push('Ghostscript unavailable — PostScript syntax checked statically only.');
    checks.push({
      code: 'GHOSTSCRIPT_RENDER',
      label: 'Ghostscript Validation',
      status: 'warn',
      detail: 'Ghostscript binary not found; static checks completed.',
    });
  }

  const passed = errors.length === 0;
  const hasWarnings = warnings.length > 0;
  const needsManualReview = !passed || hasWarnings;

  return {
    profile,
    passed,
    hasWarnings,
    needsManualReview,
    ghostscriptAvailable,
    ghostscriptVersion: gsVersion,
    epsSyntaxValid,
    hasEmbeddedRaster,
    rasterOperatorsFound: scan.rasterOperatorsFound,
    hasTransparencyOps,
    boundingBox: scan.boundingBox,
    artboardAreaPt2: area,
    nodeCount,
    pathCount,
    fileSizeBytes: stat.size,
    checks,
    warnings,
    errors,
    renderedPreviewPath,
  };
}
