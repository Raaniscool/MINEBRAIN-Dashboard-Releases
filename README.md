# MINEBRAIN Dashboard

Windows-first Electron desktop control center for a local Minecraft Java server and MINEBRAIN.

## Features

- Minecraft Java status: server version, MOTD, online player count, and sampled player names.
- Start, stop, and restart server, Python brain, and Node body agent.
- Detect external services and an already-running `body_agent.js` to avoid launching duplicate bots.
- Live output from services started by Dashboard and a server command console for Dashboard-managed servers.
- Allowlisted `server.properties` editor (server must be stopped).
- ZIP world backups (server must be stopped).
- Local CPU, RAM, OS, and process monitoring.
- AI Monitor telemetry timeline.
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

The release workflow in `.github/workflows/release.yml` runs when a `v*` tag is pushed. It installs dependencies, runs tests, builds the Windows NSIS installer, verifies that the installer and `latest.yml` exist, then performs a separate sequential upload of the installer, blockmap, and update manifest. The second upload is intentional: it prevents a successful build from leaving a release with only partial updater assets.

To publish a new version:

1. Increment `version` in `package.json` (for example, `0.2.2` to `0.2.3`).
2. Commit and push the source changes to the release repository's `main` branch.
3. Create and push the matching tag:

   ```powershell
   git tag v0.2.3
   git push origin v0.2.3
   ```

4. Wait for the `Build and publish Windows dashboard` GitHub Actions workflow to finish successfully.
5. Verify the GitHub Release has all three assets: the NSIS `.exe` installer, its `.blockmap`, and `latest.yml`.
6. The installed Dashboard can then use **Check updates**, **Download update**, and **Restart to install**.

Do not publish a tag until the matching source version is on `main`. The tag name must match the `version` in `package.json` exactly with a leading `v`.

## Initial setup

The initial installed NSIS version is a one-time manual installation. After that, future published releases can be installed from inside the app.

The release repository contains only dashboard application source and release artifacts. Do not add Minecraft worlds, player data, SQLite memory databases, credentials, or the private MinecraftAI source repository.

## Local data and safety

Settings live in Electron's user-data folder. The updater changes application files only; it does not overwrite the configured MinecraftAI project folder, server folder, world saves, backups, or agent memory. Backups require the Minecraft server to be stopped. Restore is intentionally not automated.

## Current release

The v0.2.1 release is superseded because its uploaded asset set was incomplete. Use v0.2.2 once its GitHub Actions build has completed and the release page has been checked for the installer, blockmap, and `latest.yml`. The one-time installer must be the NSIS Setup executable, not the portable build or a blockmap.
