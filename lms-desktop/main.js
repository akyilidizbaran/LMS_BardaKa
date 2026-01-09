const { app, BrowserWindow, shell, Menu, dialog, Tray, nativeImage, session } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const { autoUpdater } = require('electron-updater');
const log = require('electron-log');

const DEV_SERVER_URL = process.env.LMS_DESKTOP_URL || 'http://localhost:4000';
const API_BASE_URL = process.env.ELECTRON_API_BASE_URL
  || process.env.NEXT_PUBLIC_API_BASE
  || 'http://localhost:3000';
const AUTO_UPDATE_ENABLED = process.env.AUTO_UPDATE_ENABLED === 'true';
const AUTO_UPDATE_URL = process.env.AUTO_UPDATE_URL;
const MINIMIZE_TO_TRAY = process.env.MINIMIZE_TO_TRAY === 'true';
const START_MINIMIZED = process.env.START_MINIMIZED === 'true';
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;

let mainWindow;
let rendererProcess;
let tray;
let isQuitting = false;

const getIconPath = () => {
  const iconPath = path.join(__dirname, 'build', 'icon.ico');
  return fs.existsSync(iconPath) ? iconPath : undefined;
};

const getTrayIconPath = () => {
  const candidates = process.platform === 'darwin'
    ? ['trayTemplate.png', 'tray.png', 'icon.icns', 'icon.ico']
    : ['tray.png', 'icon.ico'];
  for (const name of candidates) {
    const candidate = path.join(__dirname, 'build', name);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
};

const getStateFile = () => path.join(app.getPath('userData'), 'window-state.json');

const readWindowState = () => {
  const fallback = { width: 1200, height: 800 };
  try {
    const raw = fs.readFileSync(getStateFile(), 'utf8');
    const parsed = JSON.parse(raw);
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
};

const saveWindowState = (win) => {
  if (!win) return;
  try {
    const bounds = win.getBounds();
    fs.mkdirSync(path.dirname(getStateFile()), { recursive: true });
    fs.writeFileSync(getStateFile(), JSON.stringify(bounds));
  } catch {
    // Ignore state write failures.
  }
};

const isPortFree = (port) => new Promise((resolve) => {
  const tester = net.createServer()
    .once('error', () => resolve(false))
    .once('listening', () => tester.close(() => resolve(true)))
    .listen(port, '127.0.0.1');
});

const findAvailablePort = async (startPort) => {
  const base = Number.isNaN(startPort) ? 4000 : startPort;
  for (let port = base; port < base + 20; port += 1) {
    if (await isPortFree(port)) return port;
  }
  return base;
};

const waitForUrl = (url, timeoutMs = 15000) => new Promise((resolve, reject) => {
  const startedAt = Date.now();
  const client = url.startsWith('https') ? https : http;

  const attempt = () => {
    const req = client.get(url, (res) => {
      res.destroy();
      resolve();
    });
    req.on('error', (err) => {
      if (Date.now() - startedAt > timeoutMs) {
        reject(err);
      } else {
        setTimeout(attempt, 300);
      }
    });
  };

  attempt();
});

const startRendererServer = async () => {
  const rendererRoot = path.join(process.resourcesPath, 'renderer');
  const serverEntry = path.join(rendererRoot, 'server.js');
  if (!fs.existsSync(serverEntry)) {
    throw new Error('Renderer server not found. Run "npm run desktop:build" first.');
  }

  const requestedPort = parseInt(process.env.LMS_DESKTOP_PORT || '4000', 10);
  const port = await findAvailablePort(requestedPort);
  const serverUrl = `http://127.0.0.1:${port}`;

  rendererProcess = spawn(process.execPath, [serverEntry], {
    cwd: rendererRoot,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(port),
      NODE_ENV: 'production',
      NEXT_PUBLIC_API_BASE: API_BASE_URL
    },
    stdio: 'inherit'
  });

  await waitForUrl(serverUrl);
  return serverUrl;
};

const createWindow = async () => {
  const { width, height, x, y } = readWindowState();
  const icon = getIconPath();
  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    show: false,
    icon,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (!START_MINIMIZED) {
      mainWindow.show();
    }
  });

  mainWindow.on('close', (event) => {
    if (MINIMIZE_TO_TRAY && !isQuitting) {
      event.preventDefault();
      mainWindow.hide();
      return;
    }
    saveWindowState(mainWindow);
  });

  const appUrl = app.isPackaged ? await startRendererServer() : DEV_SERVER_URL;
  await mainWindow.loadURL(appUrl);

  const appOrigin = new URL(appUrl).origin;
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(appOrigin)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  // Setup download manager for this window
  setupDownloadManager(mainWindow);
};

/**
 * Download Manager - handles file downloads with progress and save dialog
 */
const setupDownloadManager = (win) => {
  const ses = win.webContents.session;

  ses.on('will-download', (event, item, webContents) => {
    const fileName = item.getFilename();
    const totalBytes = item.getTotalBytes();

    // Show save dialog for large files (> 5MB) or all files if preferred
    const downloadsPath = app.getPath('downloads');
    const defaultPath = path.join(downloadsPath, fileName);
    item.setSavePath(defaultPath);

    log.info(`[Download] Started: ${fileName} (${(totalBytes / 1024 / 1024).toFixed(2)} MB)`);

    // Track progress
    item.on('updated', (event, state) => {
      if (state === 'interrupted') {
        log.warn(`[Download] Interrupted: ${fileName}`);
      } else if (state === 'progressing') {
        if (item.isPaused()) {
          log.info(`[Download] Paused: ${fileName}`);
        } else {
          const received = item.getReceivedBytes();
          const percent = totalBytes > 0 ? Math.round((received / totalBytes) * 100) : 0;
          // Update taskbar progress on Windows
          if (process.platform === 'win32' && win) {
            win.setProgressBar(percent / 100);
          }
        }
      }
    });

    item.once('done', (event, state) => {
      // Clear taskbar progress
      if (process.platform === 'win32' && win) {
        win.setProgressBar(-1);
      }

      if (state === 'completed') {
        log.info(`[Download] Completed: ${fileName}`);
        // Show notification
        dialog.showMessageBox(win, {
          type: 'info',
          title: 'Download Complete',
          message: `Downloaded: ${fileName}`,
          buttons: ['Open Folder', 'OK'],
          defaultId: 1
        }).then(({ response }) => {
          if (response === 0) {
            shell.showItemInFolder(item.getSavePath());
          }
        });
      } else {
        log.error(`[Download] Failed: ${fileName} - ${state}`);
        dialog.showErrorBox('Download Failed', `Failed to download: ${fileName}`);
      }
    });
  });
};

const toggleMainWindow = () => {
  if (!mainWindow) return;
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
};

const updateTrayMenu = () => {
  if (!tray) return;
  const isVisible = mainWindow && mainWindow.isVisible();
  const template = [
    {
      label: isVisible ? 'Hide' : 'Show',
      click: toggleMainWindow
    },
    {
      label: 'Open LMS',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
};

const createTray = () => {
  const trayIconPath = getTrayIconPath();
  if (!trayIconPath) return;
  const icon = nativeImage.createFromPath(trayIconPath);
  tray = new Tray(icon);
  tray.setToolTip('LMS Desktop');
  updateTrayMenu();
  tray.on('double-click', toggleMainWindow);
  if (mainWindow) {
    mainWindow.on('show', updateTrayMenu);
    mainWindow.on('hide', updateTrayMenu);
  }
};

const initAutoUpdate = () => {
  if (!AUTO_UPDATE_ENABLED) return;
  if (!AUTO_UPDATE_URL) {
    log.info('AUTO_UPDATE_URL missing, skipping auto-update checks.');
    return;
  }

  autoUpdater.logger = log;
  autoUpdater.autoDownload = true;
  try {
    autoUpdater.setFeedURL({ provider: 'generic', url: AUTO_UPDATE_URL });
  } catch (err) {
    log.error('Failed to set auto update feed URL:', err);
    return;
  }

  autoUpdater.on('update-available', () => {
    dialog.showMessageBox({
      type: 'info',
      title: 'Update Available',
      message: 'A new update is available. Downloading now...'
    });
  });

  autoUpdater.on('update-downloaded', async () => {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: 'Update Ready',
      message: 'Update downloaded. Restart to install?',
      buttons: ['Restart', 'Later'],
      defaultId: 0,
      cancelId: 1
    });
    if (response === 0) {
      autoUpdater.quitAndInstall();
    }
  });

  autoUpdater.on('error', (err) => {
    log.error('Auto update error:', err);
  });

  autoUpdater.checkForUpdatesAndNotify().catch((err) => log.error(err));
  setInterval(() => {
    autoUpdater.checkForUpdates().catch((err) => log.error(err));
  }, UPDATE_INTERVAL_MS);
};

const createMenu = () => {
  const showAbout = () => {
    dialog.showMessageBox({
      title: 'LMS Desktop',
      message: 'LMS Desktop',
      detail: `Version ${app.getVersion()}`,
      buttons: ['OK']
    });
  };

  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      label: 'Help',
      submenu: [
        { label: 'About LMS Desktop', click: showAbout }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
};

app.whenReady().then(() => {
  createMenu();
  createWindow().then(() => {
    createTray();
    initAutoUpdate();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  if (rendererProcess) {
    rendererProcess.kill();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
