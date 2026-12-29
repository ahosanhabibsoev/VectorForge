# VectorForge — Smart Bulk Vectorization Suite (Adobe Stock EPS Edition)

**VectorForge** is an offline, open-source smart raster-to-vector desktop/web application built with **TypeScript, React, Express, Sharp, and Ghostscript**. It converts PNG, JPG, JPEG, and WebP artwork into **pure-vector, editable SVG masters and Adobe Stock–ready EPSF-3.0 files** — either individually in bulk (**Mode A**) or arranged on a single editable vector sheet (**Mode B**).

![VectorForge Demo](public/example.png)
![VectorForge Demo](public/example2.png)


---

## Key Features

- **Clean-Room 7-Stage Smart Vectorizer (`engine/vectorizer.ts`)**
  - **Ultra 4K / Native 8K Trace Resolution** (default up to `3840px`, optional native up to `8192px`)
  - **Smart Multi-Tier Auto-Upscale** (`4×` Lanczos3 for `≤ 350px`, `2×` for `351–750px`, optional `Edge Sharpen`)
  - **Adaptive Line-Art Ink Boost** (Otsu thresholding for pure `#000000` / `#FFFFFF` monochrome scans & sketches)
  - **16³ 3D RGB Histogram + Core-Pixel Palette Discovery** (rich, accurate colors without muddy gray halos)
  - **Shared Topological Boundary Arc Graph** (each seam between adjacent colors is fitted once — zero gaps or color bleed)
  - **3-Phase Sub-Pixel Contour Energy Optimizer** (staircase relaxation → sharp corner puncturing → curvature polish)
  - **Overshoot-Free Schneider Cubic Bézier Fitting** with straight-line snapping
- **Two Processing Modes**
  - **Mode A (Default) — Separate Asset Batch:** 25–30+ images processed independently into separate SVG masters, EPS files, and preflight reports.
  - **Mode B — Combined Vector Sheet:** Vectorizes each asset separately and arranges editable vector groups onto one configurable artboard.
- **Professional EPSF-3.0 Exporter & Ghostscript Preflight (`engine/exporters.ts`, `engine/preflight.ts`)**
  - Pure-vector `%%LanguageLevel: 2` PostScript (`newpath`, `moveto`, `lineto`, `curveto`, `closepath`, `eofill`)
  - Zero embedded raster images, zero transparency operators, coordinate integrity check (`NaN`/`Infinity`)
  - Real **Ghostscript** syntax & render validation + side-by-side / overlay comparison UI
- **Robust Bulk Queue Management (`engine/queue.ts`)**
  - Pause, Resume, Cancel, Retry Failed, Failure Isolation, Memory-Aware Concurrency (`1 / 2 / 4 / Auto`)
  - SHA-256 exact & 64-bit dHash perceptual duplicate/similarity detection
  - Organized output directory with HTML & JSON batch summaries and optional ZIP backup
  - Restart recovery that honestly marks interrupted jobs for retry

---

## Quick Start

See **[SETUP.md](SETUP.md)** for full step-by-step installation instructions.

```bash
git clone https://github.com/ahosanhabibsoev/VectorForge.git
cd VectorForge
npm install
npm run build
npm start
```

On Windows, you can also double-click `Start_VectorForge.bat` after running `npm install` and `npm run build`.

---

## Project Structure

```text
VectorForge/
├── engine/
│   ├── vectorizer.ts      # 7-stage shared-boundary vectorization engine
│   ├── exporters.ts       # SVG master, EPSF-3.0, and Mode B sheet exporter
│   ├── preflight.ts       # Adobe Stock & Ghostscript EPS validator
│   ├── imageAnalyzer.ts   # Classification, noise/edge analysis, SHA-256 & dHash
│   ├── outputManager.ts   # Atomic writes, HTML/JSON reports, ZIP backup
│   ├── pipeline.ts        # Per-job 11-step automated pipeline
│   ├── presets.ts         # 10 clean-room preset profiles & defaults
│   └── queue.ts           # Concurrency-controlled queue & restart recovery
├── server/
│   └── index.ts           # Express API + SSE live progress + static UI server
├── shared/
│   └── types.ts           # Shared TypeScript data models
├── src/
│   ├── App.tsx            # Main batch dashboard UI
│   ├── api.ts             # Frontend API client
│   ├── index.css          # Dark studio styling
│   └── components/        # SettingsPanel, SheetLayoutPanel, ComparisonModal, SimilarityModal
├── tests/
│   └── run_batch_test.ts  # 30-image mixed batch & preflight test suite
├── Start_VectorForge.bat  # One-click Windows launcher
├── SETUP.md               # Detailed setup & troubleshooting guide
└── LICENSE                # MIT License
```

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run build` | Build the production React UI into `dist/` |
| `npm start` | Start the local server (`http://127.0.0.1:4177`) and open the app window |
| `npm run dev:server` | Run the backend server in dev mode |
| `npm run dev:ui` | Run the Vite dev server (`http://localhost:5173`) |
| `npm run test:batch` | Run the automated 30-image Mode A + Mode B + preflight test suite |

---

## Advisory Note

Technical EPS preflight validation verifies pure-vector structure, bounding boxes, and Ghostscript rendering. It does **not** guarantee Adobe Stock editorial/content acceptance or legal originality. Always review final assets before submission.

## License

Released under the [MIT License](LICENSE).
