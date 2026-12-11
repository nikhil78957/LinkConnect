const {
  app,
  BrowserWindow,
  ipcMain,
  desktopCapturer,
  screen,
  clipboard,
  dialog,
  shell,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { InputInjector } = require('./input-injector');

let mainWindow = null;
const injector = new InputInjector();
let activeDisplayBounds = { x: 0, y: 0, width: 1920, height: 1080 };

function getConfigPath() {
  return path.join(app.getPath('userData'), 'desklink-config.json');
}

function loadConfig() {
  const cfgPath = getConfigPath();
  const defaults = {
    deskId: null,
    alias: os.hostname() || 'Windows PC',
    signalingUrl: process.env.DESKLINK_SERVER || 'wss://desklink-signaling-cfmc.onrender.com',
    unattendedEnabled: false,
    unattendedHash: null,
    recentDesks: [],
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ],
  };

  try {
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      return { ...defaults, ...parsed };
    }
  } catch (err) {
    console.error('Failed to read config:', err);
  }
  return defaults;
}

function saveConfig(partial) {
  const current = loadConfig();
  const next = { ...current, ...partial };
  fs.mkdirSync(path.dirname(getConfigPath()), { recursive: true });
  fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    title: 'DeskLink — Remote Desktop',
    backgroundColor: '#0f1117',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();

  // Warm up PowerShell SendInput compiler in background on Windows
  if (process.platform === 'win32') {
    setTimeout(() => injector.ensureStarted(), 600);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  injector.dispose();
  if (process.platform !== 'darwin') app.quit();
});

// IPC Handlers
ipcMain.handle('get-config', () => loadConfig());

ipcMain.handle('save-config', (_event, partial) => saveConfig(partial));

ipcMain.handle('hash-password', (_event, password) => {
  if (!password) return null;
  return crypto.createHash('sha256').update(String(password)).digest('hex');
});

ipcMain.handle('get-sources', async () => {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 320, height: 180 },
  });
  const displays = screen.getAllDisplays();

  return sources.map((src, idx) => {
    const disp =
      displays.find((d) => String(d.id) === String(src.display_id)) ||
      displays[idx] ||
      screen.getPrimaryDisplay();

    const scale = disp.scaleFactor || 1;
    return {
      id: src.id,
      name: src.name,
      displayId: src.display_id,
      thumbnail: src.thumbnail.toDataURL(),
      bounds: {
        x: Math.round(disp.bounds.x * scale),
        y: Math.round(disp.bounds.y * scale),
        width: Math.round(disp.bounds.width * scale),
        height: Math.round(disp.bounds.height * scale),
      },
    };
  });
});

ipcMain.on('set-active-display', (_event, bounds) => {
  if (bounds && typeof bounds.width === 'number' && typeof bounds.height === 'number') {
    activeDisplayBounds = bounds;
  }
});

ipcMain.on('inject-input', (_event, evt) => {
  injector.handleEvent(evt, activeDisplayBounds);
});

ipcMain.handle('clipboard-read', () => clipboard.readText());

ipcMain.handle('clipboard-write', (_event, text) => {
  clipboard.writeText(String(text || ''));
  return true;
});

ipcMain.handle('notify-incoming', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.flashFrame(true);
});

ipcMain.handle('pick-files', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
  });
  if (res.canceled) return [];

  return res.filePaths.map((fp) => {
    const stat = fs.statSync(fp);
    return {
      path: fp,
      name: path.basename(fp),
      size: stat.size,
    };
  });
});

ipcMain.handle('read-file-chunk', async (_event, { filePath, offset, length }) => {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buf, 0, length, offset);
    return buf.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
});

ipcMain.handle('save-received-file', async (_event, { name, chunks }) => {
  const downloadsDir = app.getPath('downloads');
  const safeName = path.basename(name || 'received-file').replace(/[<>:"/\\|?*]/g, '_');
  const ext = path.extname(safeName);
  const base = path.basename(safeName, ext);

  let targetPath = path.join(downloadsDir, safeName);
  let counter = 1;
  while (fs.existsSync(targetPath)) {
    targetPath = path.join(downloadsDir, `${base} (${counter})${ext}`);
    counter++;
  }

  const buffers = chunks.map((c) => Buffer.from(c));
  fs.writeFileSync(targetPath, Buffer.concat(buffers));
  return targetPath;
});

ipcMain.handle('show-in-folder', (_event, filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    shell.showItemInFolder(filePath);
  }
});
