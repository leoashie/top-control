# Top Control

**Control your Windows PC from your phone — zero phone app, zero subscription, 3D glass UI, Windows UI Automation, and Vision AI.**

Top Control runs as a sleek floating notch at the top of your Windows screen and serves a mobile-first web remote over Wi-Fi (or from anywhere via a free Cloudflare Quick Tunnel). Scan the QR code, enter the 4-digit PIN, and control almost anything on your PC.

**[Download Top Control v0.5.0 for Windows (.exe)](https://github.com/leoashie/top-control/releases/latest)**

---

## What's New in v0.5.0

- **Windows UI Automation:** Inspect buttons, inputs, links, and menus inside active Windows apps (`inspect ui`), click elements by name (`click ui Sign In`), type directly into fields (`type ui Search | lo-fi`), or click exact screen coordinates (`click at 640 360`).
- **Vision + Observe-Act-Verify AI Agent:** Complex natural-language requests run a multi-step observe -> act -> verify loop (up to 8 steps) that can read the active window's UI tree, inspect screenshots visually with multimodal AI, and honestly report every real step—never faking success or guessing passwords.
- **Public-Ready Polish:** Clean `Start with Windows` toggle (HKCU Run registry + portable-safe), non-blocking GitHub Release update checker, and live AI Brain Status indicator in the phone UI.

## Core Features

### Windows Floating Notch Hub
- Always-on-top glossy notch pill centered at the top of your screen
- Expands into **Pair**, **Clipboard**, **Shelf**, **Controls**, **Tasks**, and **Settings**
- Live QR code, LAN URL, rotating 4-digit PIN, and optional **Internet Access (Anywhere)** via Cloudflare Quick Tunnel
- **Start with Windows** toggle and automatic **Update Checker**

### Zero-Install Phone Remote (Browser / PWA)
- **3D Glass 4-Tab Dock:** `Trackpad`, `Tasks`, `Controls`, and `Drop`
- **Trackpad:** Relative cursor movement, tap-to-click, two-finger scroll, Left/Right buttons, `Type to PC…`, and collapsible `Keys` bar
- **Tasks & AI Agent:** Natural-language tasks, live window `Focus`/`Close` rows, screenshot `Refresh` & tap-to-zoom, AI Brain Status chip, and recent-task chips
- **Controls:** 3D glowing Play/Pause orb, media/volume/brightness, power controls, presentation & browser tab shortcuts
- **Drop:** Two-way clipboard sync, drag-and-drop file shelf, and browse/download/upload for PC `Downloads`, `Desktop`, and `Documents`

## Quick Start (Windows)

1. Download **`TopControl-Windows-v5.0.exe`** from the [latest GitHub Release](https://github.com/leoashie/top-control/releases/latest).
2. Double-click to launch — the floating notch appears at the top of your screen.
3. Scan the QR code with your phone camera (same Wi-Fi, or toggle **Internet Access** for anywhere access).
4. Enter the 4-digit PIN if not auto-filled. You're connected.

## Built-In Commands ($0, No API Key Required)

- **Apps & Windows:** `open <app or url>`, `focus <app>`, `close <app>`, `kill <process>`, `windows`, `apps`, `show desktop`
- **Inside Apps (UI Automation):** `inspect ui`, `click ui <button>`, `type ui <field> | <text>`, `click at <x> <y>`, `double click at <x> <y>`, `right click at <x> <y>`
- **Input & Media:** `type <text>`, `press <combo>`, `volume <0-100>`, `volume up/down`, `mute/unmute`, `play/pause`, `next/prev`, `brightness <0-100>`
- **Files & System:** `install <app>`, `find <filename>`, `files downloads`, `screenshot`, `clipboard`, `wifi`, `disk`, `battery`, `uptime`, `ip`, `status`, `lock`, `sleep`, `shell <powershell>`

## Development

```bash
npm install
npm test
npm run build
npm run dev
```

To build the Windows portable executable:

```bash
npm run dist:win
```
