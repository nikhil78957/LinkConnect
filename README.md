# AnyDesk Clone (DeskLink)

A lightweight, cross-network remote desktop application inspired by AnyDesk, built with **Electron**, **WebRTC**, and a **Node.js WebSocket signaling server**. Designed to be packaged into a **single portable `.exe`** on Windows with zero external software installation required.

## Features

- **9-Digit Desk IDs**: Automatic persistent 9-digit ID per machine (e.g., `482 910 374`) with one-click copy.
- **Interactive & Unattended Access**:
  - Incoming connection prompt with **Accept / Reject** and granular permissions (Mouse & Keyboard, Clipboard, File Transfer).
  - Optional **Unattended Access Password** (SHA-256 hashed) for instant remote login without manual acceptance.
- **Low-Latency WebRTC Screen Sharing**: Hardware-accelerated desktop capture via Electron `desktopCapturer`, monitor selector, and STUN/TURN NAT traversal for connecting anywhere.
- **Native Windows Input Control**: Built-in PowerShell + `user32.dll` (`SendInput`) input injector — no C++ build tools or Python runtime required on target machines.
- **Drag-and-Drop File Transfer**: Chunked WebRTC DataChannel file transfer with live progress and automatic save.
- **Clipboard Sync**: One-click or automatic text clipboard synchronization between local and remote desks.
- **Single Portable `.exe`**: Built via `electron-builder` (`portable` target) so anyone can download and run it immediately.

## Project Structure

```
├── server/                 # Node.js WebSocket signaling server
│   ├── package.json
│   └── index.js
├── client/                 # Electron desktop application
│   ├── package.json
│   ├── main.js             # Electron main process, tray, permissions, file save
│   ├── preload.js          # Secure IPC bridge
│   ├── input-injector.js   # Native Windows SendInput via persistent PowerShell
│   └── renderer/
│       ├── index.html      # AnyDesk-style UI
│       ├── styles.css
│       └── app.js          # WebRTC, DataChannels, input capture, file transfer
└── README.md
```

## Quick Start (Development)

### 1. Start the Signaling Server
```bash
cd server
npm install
npm start
```
The server listens on `ws://0.0.0.0:8080` by default (override with `PORT=8080`).

### 2. Start the Desktop Client
```bash
cd client
npm install
npm start
```
To test two clients on the same machine, run a second instance with a separate user-data directory:
```bash
npx electron . --user-data-dir=./.test-profile-2
```

## Building the Single Portable `.exe`

```bash
cd client
npm run build:exe
```
The standalone portable executable will be output to `client/dist/DeskLink-Portable.exe`.

> **Note for connecting across different networks:** Deploy `server/` to any Node.js host (Render, Railway, Fly.io, VPS) with `wss://`, then set your server URL in **Settings → Signaling Server URL** inside the app (or update `DEFAULT_SIGNALING_URL` in `client/renderer/app.js` before building).
