# MINEBRAIN Dashboard

## MINEBRAIN Dashboard additions

- **Activity Center** displays body telemetry and Dashboard process logs as readable, categorized events. Raw event details can be expanded per row.
- **Copy readable** copies a compact summary of the currently filtered records. **Copy raw rows** copies the underlying records for detailed debugging. **Export full archive** saves the complete append-only NDJSON activity archive.
- The archive is stored in the Electron app's user-data folder under `activity/minebrain-activity.ndjson`; it survives dashboard restarts.
- **Live Inventory** displays Mineflayer inventory slots 0-45, including crafting, armor, storage, hotbar, and offhand, with counts and the selected hotbar slot. It updates from the body's existing `inventory_snapshot` telemetry.


Windows-first Electron desktop control center for a local Minecraft Java server and MINEBRAIN.

## Features

- Minecraft Java status: server version, MOTD, online player count, and sampled player names.
- Start, stop, and restart server, Python brain, and Node body agent.
- Detect external services and an already-running `body_agent.js` to avoid launching duplicate bots.
- Live output from services started by Dashboard and a server command console for Dashboard-managed servers.
- Allowlisted `server.properties` editor (server must be stopped).
- ZIP world backups (server must be stopped).
- Local CPU, RAM, OS, and process monitoring.
- Categorized Activity Center with readable and raw copy, plus full persistent NDJSON archive export.
- Live Mineflayer inventory view with slot numbers, stacks, equipment, crafting, and hotbar selection.
- Persistent local settings and system-tray behavior.
- In-app GitHub Releases updater for the installed NSIS build.

## Requirements

- Windows 10/11 x64
- Node.js 22+ for building from source
- Java 21 available on PATH, or a configured Java command
- Local MinecraftAI project and Minecraft server folders

## Run from source

```powershell
npm install
npm start
```

## Build locally

```powershell
npm run dist:win
```

This creates an NSIS installer and a portable EXE. **Only the installed NSIS version supports in-app auto-updates.** The portable EXE is intended for manual replacement.

## GitHub auto-updates

The updater is configured for the public repository:

`https://github.com/Raaniscool/MINEBRAIN-Dashboard-Releases`

The release workflow in `.github/workflows/release.yml` runs when a `v*` tag is pushed. It installs dependencies, runs tests, builds the Windows NSIS installer, and publishes the installer plus `latest.yml` to a GitHub Release using the repository's `GITHUB_TOKEN`.

To publish a new version:

1. Increment `version` in `package.json` (for example, `0.2.9` to `0.3.0`).
2. Commit and push the source changes to the release repository's `main` branch.
3. Create and push the matching tag:

   ```powershell
   git tag v0.3.0
   git push origin v0.2.9
   ```

4. Wait for the `Build and publish Windows dashboard` GitHub Actions workflow to finish successfully.
5. The installed Dashboard can then use **Check updates**, **Download update**, and **Restart to install**.

Do not publish a tag until the matching source version is on `main`. The tag name must match the `package.json` version exactly with a leading `v`.

## Initial setup

This project must be committed to the public update repository once. The initial installed NSIS version is a one-time manual installation. After that, future published releases can be installed from inside the app.

The release repository contains only dashboard application source and release artifacts. Do not add Minecraft worlds, player data, SQLite memory databases, credentials, or the private MinecraftAI source repository.

## Local data and safety

Settings live in Electron's user-data folder. The updater changes application files only; it does not overwrite the configured MinecraftAI project folder, server folder, world saves, backups, or agent memory. Backups require the Minecraft server to be stopped. Restore is intentionally not automated.

## Current release

The prepared source version is v0.3.0. In addition to the v0.2.9 inventory, training-default, and telemetry improvements, this release introduces a compact operations-console redesign: a denser navigation rail, smaller status cards and panels, tighter activity and inventory rows, clearer focus states, and accessible labels for the collapsed navigation. Existing process controls, settings, backups, telemetry, activity archive, and inventory behavior are preserved. The dashboard window can show all four system metrics and all three service cards in one row at common desktop sizes. The sidebar continues to read the packaged application version directly from Electron.

- Activity records are appended through an asynchronous, bounded buffer.
- Archive writes are combined into batches instead of blocking the Electron main process per event.
- Activity updates are sent to the renderer in batches.
- The renderer coalesces UI refreshes and no longer runs a second full-snapshot polling loop.
- Activity detail JSON is formatted only when a row is expanded.
- Pending archive records are flushed during normal Dashboard shutdown.
- A loopback-only telemetry receiver accepts body events even when the agent was started externally from PowerShell.

The v0.2.7 validation workflow runs the Node test suite and JavaScript syntax
checks. After the release workflow succeeds, verify that the GitHub Release
contains the NSIS installer, its .blockmap, and latest.yml.
