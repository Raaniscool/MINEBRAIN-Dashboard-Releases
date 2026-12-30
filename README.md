# MINEBRAIN Dashboard

A Windows desktop control center for a local Minecraft Java server and MINEBRAIN.

## Compact native build

Version 0.4.0 moves the desktop shell from Electron to **Tauri 2**. The dashboard keeps its existing HTML/CSS interface, while the desktop backend is native Rust and the interface is rendered by Windows WebView2. Chromium and Node.js are no longer bundled into the installer.

The Windows NSIS installer is designed to stay below 50 MB. WebView2 uses the download-bootstrapper install mode, so the runtime is not bundled into the application installer. Windows 10/11 systems generally already have the WebView2 runtime; otherwise the installer can retrieve it during setup.

## Current features

- Start, stop, and restart the Minecraft server, Python brain, and Node body process.
- Detect Minecraft and Python brain services already listening on their configured ports.
- Send commands to a server started by the dashboard.
- Read and edit the allowlisted `server.properties` settings.
- Create ZIP world backups while the server is stopped.
- View local CPU, RAM, OS, process, inventory, telemetry, and activity information.
- Persist dashboard settings and archive telemetry/log activity in the app data directory.
- Browse project/server/backup folders and export the activity archive.

## Known differences from the Electron build

- Automatic in-app updating is not enabled yet. **Check updates** opens the manual GitHub Releases flow.
- The system-tray hide/restore behavior is not migrated yet.
- Minecraft status shows live ping/version/player details when available; local process status is refreshed from the native backend.
- The Tauri backend is still in preview and needs live testing against the user's actual MinecraftAI and server folders before replacing the existing Electron build.

The old Electron build remains available on its existing branch and is not overwritten by this experiment.

## Requirements

- Windows 10 or 11, x64
- WebView2 runtime (installed on most supported Windows systems; bootstrapper can install it)
- Java available on PATH, or a configured Java executable
- Node.js and Python environment in the configured MinecraftAI project folder

## Build from source

Install Node.js 22+ and the stable Rust toolchain, then run:

```powershell
npm install
npm run tauri:build
```

The installer is written to:

`src-tauri/target/release/bundle/nsis/`

Run tests with:

```powershell
npm test
cargo check --manifest-path src-tauri/Cargo.toml
```

## GitHub preview builds

Push to `work/tauri-compact-dashboard-20261229` to run the Windows build workflow. The workflow checks the JavaScript tests, compiles the Rust backend, builds the NSIS installer, reports its size, and uploads it as a 14-day Actions artifact.

No release is published automatically from the preview branch.

## Local data and safety

Settings and the activity archive are stored under the current Windows user's local application data directory in `MINEBRAIN Dashboard`. The updater/manual download flow changes dashboard files only. It does not overwrite MinecraftAI source, world saves, backups, or agent memory.

Backups require the Minecraft server to be stopped. Restore is intentionally not automated.
