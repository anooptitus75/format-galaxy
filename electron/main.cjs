// Electron shell for Format Galaxy.
// Starts the local conversion API on 127.0.0.1 and opens the app in a window.
const { app, BrowserWindow, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const os = require('node:os');

const APP_URL_SCHEME = 'http://127.0.0.1:';
const LOG_FILE = path.join(os.tmpdir(), 'format-galaxy-main.log');
let mainWindow = null;
let serverHandle = null;
let appUrl = '';

function log(line) {
  try {
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${line}\n`);
  } catch {
    /* ignore */
  }
}

process.on('uncaughtException', (e) => {
  log(`uncaughtException: ${e && e.stack ? e.stack : e}`);
});
process.on('unhandledRejection', (e) => {
  log(`unhandledRejection: ${e && e.stack ? e.stack : e}`);
});
log('main.cjs loaded');

async function startApi() {
  const entry = path.join(__dirname, '..', 'server', 'index.mjs');
  const { startServer } = await import(pathToFileURL(entry).href);
  const distDir = path.join(__dirname, '..', 'dist');
  // Prefer 8787, then the next free ports, then any free port.
  const ports = [];
  for (let p = 8787; p < 8800; p++) ports.push(p);
  ports.push(0);
  for (const port of ports) {
    try {
      serverHandle = await startServer({ port, serveDist: true, distDir });
      log(`API listening on port ${serverHandle.port}`);
      return serverHandle.port;
    } catch (e) {
      if (e && e.code === 'EADDRINUSE') continue;
      throw e;
    }
  }
  throw new Error('No free port for the local API.');
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: '#07080c',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    title: 'Format Galaxy',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Keep the app in its own window. Open outside links in the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(APP_URL_SCHEME)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(appUrl)) {
      event.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  await mainWindow.loadURL(appUrl);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      log('app ready, starting API');
      const port = await startApi();
      appUrl = `http://127.0.0.1:${port}/`;
      log(`opening ${appUrl}`);
      await createWindow();
      log('window created');
    } catch (e) {
      log(`Startup failed: ${e && e.stack ? e.stack : e}`);
      dialog.showErrorBox('Format Galaxy could not start', String((e && e.message) || e));
      app.exit(1);
    }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    try {
      if (serverHandle && serverHandle.server) serverHandle.server.close();
    } catch {
      /* ignore */
    }
  });
}
