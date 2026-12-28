# VectorForge — Setup Guide

Follow these steps to install and run **VectorForge** locally on your machine.

---

## 1. Prerequisites

| Requirement | Version | Purpose |
| --- | --- | --- |
| **Node.js** | `20+` (LTS recommended, e.g. `22` / `24` / `26`) | Runtime for the vectorization engine, server, and UI build |
| **npm** | Included with Node.js | Package management |
| **Git** | Any recent version | Cloning the repository |
| **Ghostscript** *(strongly recommended)* | `10.x` (`gswin64c.exe` on Windows) | Real EPS syntax validation & preview rendering |

### Installing Ghostscript on Windows

Download and install Ghostscript 64-bit from the official site or via `winget`:

```powershell
winget install ArtifexSoftware.Ghostscript
```

VectorForge automatically checks:
- `%LOCALAPPDATA%\Programs\gs\gs10.08.1\bin\gswin64c.exe`
- `C:\Program Files\gs\gs10.08.1\bin\gswin64c.exe`
- `C:\Program Files\gs\gs10.05.0\bin\gswin64c.exe`
- `C:\Program Files\gs\gs10.04.0\bin\gswin64c.exe`

*(If Ghostscript is not installed, VectorForge still converts images to SVG and EPS, using static PostScript syntax checks instead of live rendering.)*

---

## 2. Clone & Install

```bash
git clone https://github.com/ahosanhabibsoev/VectorForge.git
cd VectorForge
npm install
```

---

## 3. Build the UI

```bash
npm run build
```

This compiles the React/TypeScript frontend into `dist/`.

---

## 4. Run VectorForge

### Option A — Standard command (All OS)

```bash
npm start
```

The server starts at **`http://127.0.0.1:4177`** and opens an app window automatically on Windows (via Edge or Chrome `--app` mode).

### Option B — One-click Windows launcher

Double-click **`Start_VectorForge.bat`** inside the project folder.

### Option C — Development mode (two terminals)

Terminal 1 (backend):
```bash
npm run dev:server
```

Terminal 2 (frontend with hot reload):
```bash
npm run dev:ui
```

Open `http://localhost:5173`.

---

## 5. Run the Automated Test Suite

```bash
npm run test:batch
```

This generates a 30-image mixed test set (PNG/JPG/WebP, an exact duplicate, and an intentionally corrupted file) and verifies:
1. Mode A separate-asset conversion & failure isolation
2. Duplicate & perceptual similarity detection
3. Pure-vector EPS preflight via Ghostscript
4. Mode B Combined Vector Sheet generation
5. Embedded-raster rejection (`colorimage`)
6. ZIP backup & honest restart recovery

---

## 6. Output Directory Structure

By default, outputs are written to `../VectorForge_Output/` (one folder above the repo root so your source folder stays clean):

```text
VectorForge_Output/
└── Batch_YYYYMMDD_HHMMSS/
    ├── EPS/                # Pure-vector EPSF-3.0 files
    ├── SVG_Master/         # Editable SVG master files
    ├── Previews/           # Ghostscript-rendered PNG previews
    ├── Preflight_Reports/  # Per-asset JSON preflight reports
    ├── Logs/               # Per-asset processing logs
    └── Batch_Summary/      # HTML & JSON summary reports + optional ZIP backup
```

Original input images are **never** overwritten.

---

## 7. Recommended Settings

- **Logos / Flat Icons:** Preset `Auto Recommend` or `#9 Crisp Logo`, `Trace Resolution: Ultra 4K`, `Auto-Upscale: Auto`.
- **Black & White Line Art / Sketches:** Preset `#7 Scan / Sketch` or `#8 Drawing`, keep **`Line-Art Ink Boost`** enabled for pure `#000000` / `#FFFFFF`.
- **4K / 8K High-Detail Artwork:** Set `Trace Resolution` to **`Native Full (up to 8K)`** and `1 Worker (Safe)`.

---

## 8. Troubleshooting

- **`sharp` install error:** Make sure Node.js `20+` is installed, then re-run `npm install`.
- **Port `4177` already in use:** Close any previously running VectorForge terminal window, or set a custom port:
  ```powershell
  $env:PORT = 4188; npm start
  ```
- **Ghostscript not detected:** Verify `gswin64c.exe` exists under `Program Files\gs\` or `%LOCALAPPDATA%\Programs\gs\`.
