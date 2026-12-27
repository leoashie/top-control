# Top Control

Top Control is a $0 Windows floating notch / top-bar hub plus a zero-install phone remote. The PC app draws an always-on-top pill, runs a local Wi-Fi HTTP + WebSocket server, and serves a mobile web UI. Scan the QR code, enter the 4-digit PIN, and control the PC from the phone browser. No phone app, no cloud hosting, no paid services.

On Linux the same server, pairing flow, clipboard history, and file shelf run with a mock input backend so development and CI stay fully testable.

## Features

**Windows notch hub**
- Frameless always-on-top pill centered at the top of the screen
- Expands into Pair, Clipboard, Shelf, Quick Controls, and Tasks
- Live QR code, LAN URL, rotating 4-digit PIN, connected-device status, Disconnect
- Optional **Internet Access (Anywhere)** via a free Cloudflare Quick Tunnel
- Task activity feed and optional OpenAI-compatible AI settings
- Clipboard history with copy and push-to-phone
- Drag-and-drop file shelf
- Media play/pause, previous/next, volume/mute, lock PC
- System tray menu: Show/Hide Notch, Open Pair Tab, Start with Windows, Quit
- Settings tab with a Start with Windows toggle

**Phone remote (browser only)**
- PIN / QR pairing (`?pin=` auto-fills from the QR URL)
- Box logo on the PIN screen and header, plus Add to Home Screen / PWA icons
- Session stays saved on the phone, with Logout and automatic WebSocket reconnect
- Trackpad with relative move, tap-to-click, two-finger scroll, left/right buttons
- Compact Shortcuts strip: Alt+Tab, Win+D, Ctrl+C, Ctrl+V, Ctrl+Z, Esc, Enter, Alt+F4
- Keyboard send plus Enter, Backspace, Escape, Paste
- Media, volume, lock, sleep, restart, and shutdown
- Pull PC Clipboard / Send to PC Clipboard
- Upload a file to the PC Downloads folder, browse Downloads/Desktop/Documents, Open on PC or Download to Phone
- Upload files to the PC shelf and download shelf files
- Alt+Tab, browser tabs, presentation clicker, screenshot
- Tasks tab with built-in commands, window Focus/Close buttons, screenshot Refresh and tap-to-zoom, and recent-task chips
- Optional AI task agent when an API key or local Ollama endpoint is saved

## Requirements

- Node.js 22+
- Windows 10/11 for real mouse, keyboard, media, lock, and sleep control
- Phone and PC on the same Wi-Fi network
- Linux or macOS can run the hub in mock-input mode

## Run on Windows right now

If you have a packaged build, double-click `TopControl-Windows.exe` or extract the zip and double-click `Top Control.exe`. No Node install is required for those packages.

If you only have the source zip:

1. Install Node.js 22+ from https://nodejs.org
2. Double-click `Run-Top-Control.bat`
3. The script checks Node, runs `npm install`, builds, and launches Top Control

## Run locally

```bash
npm install
npm test
npm run build
npm run dev
```

`npm run dev` builds the phone UI, starts the notch renderer, and launches Electron. The notch appears at the top of the screen. Click it to expand.

Headless server only (useful on Linux CI):

```bash
npm run build:phone
npx electron-vite build
npm run start:headless
```

Then open the printed `http://<lan-ip>:47821/?pin=XXXX` URL.

## Connect a phone

1. Start Top Control on the PC.
2. Expand the notch and open the **Pair** tab.
3. Allow the app through Windows Firewall on private networks if prompted. The server listens on TCP `47821`.
4. Scan the QR code with the phone camera, or open the shown Wi-Fi URL.
5. Confirm the 4-digit PIN. The PIN rotates every 5 minutes; tap **New PIN** to rotate immediately.
6. Use Trackpad, Media, Drop, Shortcuts, and Tasks. **Disconnect** on the PC revokes the phone session.

The phone never installs an app. The PC serves the UI directly.

## Internet Access (Anywhere)

Turn on **Internet Access (Anywhere)** in the Pair tab to start a free Cloudflare Quick Tunnel. If `cloudflared` is not already installed, Top Control downloads the official Windows binary into the app user data folder. The QR code and share link switch to the generated `https://*.trycloudflare.com` URL, and the phone uses `wss://` automatically. Pairing still requires the 4-digit PIN, and failed PIN attempts are rate-limited. Turn the toggle off to stop the tunnel.

## Tasks

The phone **Tasks** tab can run built-in commands with no API key:

- `open <url or app>` — Chrome, Edge, VS Code, Notepad, Calculator, Explorer, Terminal, Settings, Spotify, Discord, WhatsApp, YouTube, or any URL
- `google <query>` / `search <query>`, `youtube <query>`
- `windows` / `apps`, `focus <name>`, `close <name>` / `kill <name>`, `minimize all`
- `volume <0-100>`, `volume up`, `volume down`, `mute`, `unmute`, `brightness <0-100>`
- `type <text>`, `press <combo>` such as `ctrl+c` or `alt+tab`
- `clipboard` / `get clipboard`, `copy <text>`
- `files downloads|desktop|documents`
- `screenshot` — captures the PC screen and shows the image in the phone feed
- `status` / `system`, `battery`, `ip`, `processes`
- `lock`, `sleep`, `restart`, `shutdown`, `cancel shutdown`
- `shell <command>` or `run <powershell command>`

Quick chips: Screenshot PC, Open Chrome, Windows, Files, System Status, Lock PC.

To let plain-English tasks plan PC actions, save an OpenAI-compatible endpoint, API key, and model in AI Settings (Gemini, OpenRouter, Groq, OpenAI, or Ollama at `http://localhost:11434/v1`). Without a key, unrecognized text explains how to use `shell ...` or add a free key.

## Build the Windows `.exe`

Locally on Windows:

```bash
npm install
npm run dist:win
```

This writes an NSIS installer, a portable `TopControl-Windows.exe`, and a zip that contains `Top Control.exe` under `release/`.

GitHub Actions builds the same Windows packages for free:

1. Push this repo to GitHub.
2. Open **Actions** → **Build Windows**.
3. Download the `TopControl-Windows` artifact.

The workflow lives in `.github/workflows/build-windows.yml`. It runs Linux tests and the production build first, then packages the Windows app on `windows-latest`.

## Architecture

- Electron + TypeScript main process hosts the notch window, tray, clipboard watcher, and LAN server
- React + Vite renderer for the floating hub
- Separate React + Vite phone UI, built to `dist/phone` and served by the PC
- Pairing PIN + session token on HTTP and WebSocket
- File uploads use sanitized names, a 50 MB cap, and path-safe shelf IDs
- Windows input uses `koffi` + User32; other platforms use an in-memory mock controller

## Tests

```bash
npm test
```

Coverage includes pairing-token auth, PIN rate limiting, WebSocket command dispatch, clipboard history sync, shelf upload/download with traversal and size-limit checks, Downloads file transfer, the built-in task runner, window switcher results, PWA manifest and logo routes, the screenshot endpoint, and Cloudflare tunnel URL parsing.

## Project layout

```
src/main/           Electron main process, LAN server, native control
src/preload/        Secure notch bridge
src/renderer/       Floating hub UI
src/phone/          Zero-install phone remote
src/shared/         Shared protocol types
tests/              Automated server tests
.github/workflows/  Free Windows installer build
Run-Top-Control.bat 1-click Windows source launcher
```
