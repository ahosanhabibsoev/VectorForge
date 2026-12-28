import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { runEpsPreflight } from '../engine/preflight.js';
import { BatchQueueManager } from '../engine/queue.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const fixturesDir = path.join(projectRoot, 'tests', '.fixtures');
const testOutDir = path.join(projectRoot, 'tests', '.test_output');

async function generateSyntheticIcon(outPath: string, kind: number, format: 'png' | 'jpg' | 'webp' = 'png'): Promise<void> {
  const palettes = [
    ['#0f172a', '#38bdf8', '#f59e0b'],
    ['#1e1b4b', '#ec4899', '#a3e635'],
    ['#ffffff', '#2563eb', '#ef4444'],
    ['#ffffff', '#10b981', '#0f172a'],
    ['#fef3c7', '#b45309', '#1d4ed8'],
  ];
  const [bg, c1, c2] = palettes[kind % palettes.length];
  const cx = 128 + ((kind * 17) % 40) - 20;
  const cy = 128 + ((kind * 13) % 40) - 20;
  const r = 54 + (kind % 5) * 6;

  let shapeSvg = '';
  if (kind % 4 === 0) {
    shapeSvg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c1}" /><rect x="${cx - 28}" y="${cy - 28}" width="56" height="56" rx="10" fill="${c2}" />`;
  } else if (kind % 4 === 1) {
    shapeSvg = `<polygon points="128,32 220,210 36,210" fill="${c1}" /><circle cx="128" cy="150" r="34" fill="${c2}" />`;
  } else if (kind % 4 === 2) {
    shapeSvg = `<rect x="36" y="36" width="184" height="184" rx="${18 + (kind % 4) * 14}" fill="${c1}" /><path d="M70 128 Q128 ${40 + (kind % 5) * 10} 186 128 T70 128 Z" fill="${c2}" />`;
  } else {
    shapeSvg = `<path d="M128 28 L156 96 L228 102 L172 150 L190 222 L128 182 L66 222 L84 150 L28 102 L100 96 Z" fill="${c1}" /><circle cx="128" cy="128" r="24" fill="${c2}" />`;
  }

  const transparent = kind % 7 === 0 && format === 'png';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
    ${transparent ? '' : `<rect width="256" height="256" fill="${bg}" />`}
    ${shapeSvg}
  </svg>`;

  const img = sharp(Buffer.from(svg));
  if (format === 'jpg') await img.flatten({ background: bg }).jpeg({ quality: 88 }).toFile(outPath);
  else if (format === 'webp') await img.webp({ quality: 92 }).toFile(outPath);
  else await img.png().toFile(outPath);
}

async function main() {
  console.log('=== VectorForge Comprehensive 30-Image Batch Test Suite ===\n');
  await fs.rm(fixturesDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 }).catch(() => {});
  await fs.rm(testOutDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 }).catch(() => {});
  await fs.mkdir(fixturesDir, { recursive: true });
  await fs.mkdir(testOutDir, { recursive: true });

  // Build 30 mixed test assets (including real Vector Magic samples + exact duplicate + corrupted file!)
  const inputs: Array<{ path: string; originalName: string }> = [];
  const vmSampleDir = 'C:\\Program Files (x86)\\Vector Magic\\Samples';
  const vmSamples = [
    'Logo With Blending Small.png',
    'Logo With Transparency.png',
    'Logo Without Blending.png',
  ];
  for (const s of vmSamples) {
    const full = path.join(vmSampleDir, s);
    if (existsSync(full)) inputs.push({ path: full, originalName: s });
  }

  // Generate synthetic mixed PNG/JPG/WebP assets to reach 28 valid files
  let idx = 1;
  while (inputs.length < 28) {
    const fmt = idx % 5 === 0 ? 'jpg' : idx % 9 === 0 ? 'webp' : 'png';
    const name = `asset_${String(idx).padStart(3, '0')}.${fmt}`;
    const full = path.join(fixturesDir, name);
    await generateSyntheticIcon(full, idx, fmt);
    inputs.push({ path: full, originalName: name });
    idx++;
  }

  // #29: Exact duplicate of asset_001.png (tests SHA-256 duplicate detection)
  const dupPath = path.join(fixturesDir, 'asset_001_copy.png');
  await fs.copyFile(path.join(fixturesDir, 'asset_001.png'), dupPath);
  inputs.push({ path: dupPath, originalName: 'asset_001_copy.png' });

  // #30: Intentionally corrupted file (tests failure isolation!)
  const badPath = path.join(fixturesDir, 'corrupted_file.png');
  await fs.writeFile(badPath, Buffer.from('NOT_A_VALID_IMAGE_HEADER_1234567890'));
  inputs.push({ path: badPath, originalName: 'corrupted_file.png' });

  assert.equal(inputs.length, 30, 'Test set must contain exactly 30 images');
  console.log(`[1/6] Prepared ${inputs.length} mixed inputs (incl. Vector Magic samples, PNG/JPG/WebP, duplicate, corrupted).`);

  // TEST 1: Mode A — 30-image Separate Asset Batch with real concurrency=2 & failure isolation
  const mgr = new BatchQueueManager(testOutDir);
  mgr.concurrency = 2;
  mgr.globalSettings.presetId = 'auto';
  mgr.globalSettings.artboardScale = 2; // clean Adobe Stock sized artboard

  const t0 = Date.now();
  await mgr.addFiles(inputs);
  assert.equal(mgr.jobs.length, 30, 'All 30 jobs imported');
  assert.ok(mgr.duplicates.some((d) => d.kind === 'exact'), 'Exact duplicate detection must catch asset_001_copy.png');
  console.log(`[2/6] Duplicate detection found ${mgr.duplicates.length} group(s) (exact + perceptual similarity).`);

  await mgr.startBatch(false);
  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
  const sum = mgr.getSummary();

  console.log(`[3/6] Mode A 30-image batch finished in ${elapsedSec}s:`);
  console.log(`      Completed=${sum.completedCount}, Warnings=${sum.warningCount}, Failed=${sum.failedCount}, PassedPreflight=${sum.passedPreflightCount}`);
  assert.equal(sum.failedCount, 1, 'Only the corrupted file should fail');
  assert.equal(sum.completedCount + sum.warningCount, 29, 'All 29 valid images must succeed despite 1 failure');
  assert.ok(sum.summaryHtmlPath && existsSync(sum.summaryHtmlPath), 'HTML batch summary must exist');
  assert.ok(sum.summaryJsonPath && existsSync(sum.summaryJsonPath), 'JSON batch summary must exist');

  // Verify real EPS & SVG files for every valid asset + check Ghostscript validation on Vector Magic sample
  for (const job of mgr.jobs) {
    if (job.originalName === 'corrupted_file.png') {
      assert.equal(job.state, 'Failed');
      continue;
    }
    assert.ok(job.outputs.svgPath && existsSync(job.outputs.svgPath), `Missing SVG for ${job.originalName}`);
    assert.ok(job.outputs.epsPath && existsSync(job.outputs.epsPath), `Missing EPS for ${job.originalName}`);
    assert.ok(job.preflight?.passed, `EPS preflight failed for ${job.originalName}: ${job.preflight?.errors.join('; ')}`);
    assert.equal(job.preflight?.hasEmbeddedRaster, false, `Unexpected raster in ${job.originalName}`);
    if (job.originalName.includes('Logo')) {
      console.log(`      VM Sample "${job.originalName}": paths=${job.metrics?.pathCount}, nodes=${job.metrics?.nodeCount}, colors=${job.metrics?.colorCount}, fidelity=${job.metrics?.renderingSimilarityScore}%, GS=${job.preflight?.ghostscriptVersion}`);
    }
  }

  // TEST 2: Mode B — Combined Vector Sheet export + Ghostscript preflight
  mgr.mode = 'sheet';
  await mgr.generateCombinedSheet();
  assert.ok(mgr.combinedSheetEpsPath && existsSync(mgr.combinedSheetEpsPath), 'Combined sheet EPS missing');
  assert.ok(mgr.combinedSheetSvgPath && existsSync(mgr.combinedSheetSvgPath), 'Combined sheet SVG missing');
  assert.ok(mgr.combinedSheetPreflight?.passed, 'Combined sheet EPS must pass Ghostscript preflight');
  console.log(`[4/6] Mode B Combined Vector Sheet passed preflight (${mgr.combinedSheetPreflight?.pathCount} shapes, ${mgr.combinedSheetPreflight?.nodeCount} nodes).`);

  // TEST 3: Raster-content detector negative test
  const fakeRasterEps = path.join(fixturesDir, 'fake_raster.eps');
  await fs.writeFile(
    fakeRasterEps,
    `%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 100 100\n10 10 8 [10 0 0 -10 0 10] {<ffffffff>} false 3 colorimage\nshowpage\n%%EOF\n`,
  );
  const fakeReport = await runEpsPreflight({
    epsPath: fakeRasterEps,
    previewPngPath: path.join(fixturesDir, 'fake_preview.png'),
    profile: 'adobe-stock-standalone',
    pathCount: 1,
    nodeCount: 4,
  });
  assert.equal(fakeReport.hasEmbeddedRaster, true, 'Must detect embedded colorimage operator');
  assert.equal(fakeReport.passed, false, 'EPS with embedded raster must FAIL preflight');
  console.log('[5/6] Raster-content detector verified (rejected fake EPS with colorimage).');

  // TEST 4: ZIP backup + Restart recovery simulation
  const zipPath = await mgr.createZipBackup();
  assert.ok(existsSync(zipPath), 'ZIP backup must exist');

  // Simulate an interrupted job in persisted JSON
  const statePath = path.join(testOutDir, '.active_batch_state.json');
  const rawState = JSON.parse(await fs.readFile(statePath, 'utf8'));
  rawState.status = 'running';
  rawState.jobs[0].state = 'Tracing';
  await fs.writeFile(statePath, JSON.stringify(rawState, null, 2));
  const recoveredMgr = new BatchQueueManager(testOutDir);
  const rec = await recoveredMgr.loadPersistedState();
  assert.equal(rec.recovered, true);
  assert.equal(rec.interruptedCount, 1);
  assert.equal(recoveredMgr.jobs[0].state, 'Failed', 'Interrupted job must NOT falsely appear completed');
  console.log('[6/6] ZIP backup & honest restart recovery verified.');

  console.log(`\nALL TESTS PASSED! Sample outputs saved in: ${mgr.dirs?.root}`);
}

main().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
