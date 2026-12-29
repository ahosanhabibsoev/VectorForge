# VectorForge — Setup Guide

Follow these steps to install and run **VectorForge** locally on **Windows**, **macOS**, or **Linux**.

---

## 1. Prerequisites

| Requirement | Version | Purpose |
| --- | --- | --- |
| **Node.js** | `20+` (LTS recommended, e.g. `22` / `24` / `26`) | Runtime for the vectorization engine, server, and UI build |
| **npm** | Included with Node.js | Package management |
| **Git** | Any recent version | Cloning the repository |
| **Ghostscript** *(strongly recommended)* | `10.x` (`gswin64c.exe` on Windows, `gs` on macOS/Linux) | Real EPS syntax validation & preview rendering |

### Installing Node.js

- **Windows:** Download the LTS installer from [nodejs.org](https://nodejs.org/) or run:
  ```powershell
  winget install OpenJS.NodeJS.LTS
  ```
- **macOS (Homebrew):**
  ```bash
  brew install node
  ```
- **Linux (Ubuntu / Debian):**
  ```bash
  sudo apt update && sudo apt install -y nodejs npm
  ```
  *(If your distro ships Node.js older than `20`, install `20+` LTS from [nodejs.org](https://nodejs.org/) or via `nvm`.)*

### Installing Ghostscript

- **Windows:**
  ```powershell
  winget install ArtifexSoftware.Ghostscript
  ```
  VectorForge automatically scans installed versions under:
  - `%LOCALAPPDATA%\Programs\gs\gs*\bin\gswin64c.exe`
  - `C:\Program Files\gs\gs*\bin\gswin64c.exe`
  - Any directory on your `PATH`

- **macOS (Homebrew):**
  ```bash
  brew install ghostscript
  ```
  VectorForge automatically checks `/opt/homebrew/bin/gs`, `/usr/local/bin/gs`, `/usr/bin/gs`, and `PATH`.

- **Linux:**
  - **Ubuntu / Debian:**
    ```bash
    sudo apt update && sudo apt install -y ghostscript
    ```
  - **Fedora:**
    ```bash
    sudo dnf install -y ghostscript
    ```
  - **Arch Linux:**
    ```bash
    sudo pacman -S ghostscript
    ```
  VectorForge automatically checks `/usr/bin/gs`, `/usr/local/bin/gs`, `/bin/gs`, and `PATH`.

*(If Ghostscript is not installed, VectorForge still converts images to SVG and EPS, using static PostScript syntax checks instead of live rendering.)*

---

## 2. Clone the Repository

```bash
git clone https://github.com/ahosanhabibsoev/VectorForge.git
cd VectorForge
```

---

## 3. Quick Start (Automatic First-Time Setup)

You do **not** need to run `npm install` or `npm run build` manually. The launcher script installs dependencies and builds the UI automatically on the first run, then starts the app directly on subsequent runs.

### Windows

Double-click **`Start_VectorForge.bat`** inside the `VectorForge` folder.

### macOS & Linux

Make the launcher executable once, then run it:

```bash
chmod +x Start_VectorForge.sh
./Start_VectorForge.sh
```

The server starts at **`http://127.0.0.1:4177`** and opens automatically in your browser (Edge/Chrome `--app` mode on Windows, default browser via `open` on macOS or `xdg-open` on Linux).

---

## 4. Manual Setup (Alternative)

If you prefer running the steps yourself:

### Install dependencies

```bash
npm install
```

### Build the UI

```bash
npm run build
```

This compiles the React/TypeScript frontend into `dist/`.

### Start VectorForge

```bash
npm start
```

### Development mode (two terminals)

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

You can also save individual files (`EPS` / `SVG`) or download all/selected outputs in one click (**`All EPS`** / **`All SVG`**) to any folder you choose via Chrome/Edge's native folder picker. In browsers without folder-picker support (such as Firefox or Safari), batch downloads automatically bundle all requested files into a single ZIP archive.

---

## 7. Recommended Settings

- **Logos / Flat Icons:** Preset `Auto Recommend` or `#9 Crisp Logo`, `Trace Resolution: Ultra 4K`, `Auto-Upscale: Auto`.
- **Black & White Line Art / Sketches:** Preset `#7 Scan / Sketch` or `#8 Drawing`, keep **`Line-Art Ink Boost`** enabled for pure `#000000` / `#FFFFFF`.
- **4K / 8K High-Detail Artwork:** Set `Trace Resolution` to **`Native Full (up to 8K)`** and `1 Worker (Safe)`.

---

## 8. Troubleshooting

- **`sharp` install error:** Make sure Node.js `20+` is installed, then delete `node_modules` and re-run `npm install` (or run the launcher script again).
- **Port `4177` already in use:** Close any previously running VectorForge terminal window, or set a custom port:
  - **Windows (PowerShell):**
    ```powershell
    $env:PORT = 4188; npm start
    ```
  - **macOS / Linux:**
    ```bash
    PORT=4188 npm start
    ```
- **`Permission denied` running `Start_VectorForge.sh` (macOS / Linux):**
  ```bash
  chmod +x Start_VectorForge.sh
  ```
- **Ghostscript not detected:**
  - **Windows:** Verify `gswin64c.exe` exists under `Program Files\gs\` or `%LOCALAPPDATA%\Programs\gs\`.
  - **macOS / Linux:** Verify Ghostscript is installed and available by running:
    ```bash
    which gs && gs --version
    ```
