const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const binaries = require('./services/binaries');
const settingsStore = require('./services/settingsStore');
const tiktokService = require('./services/tiktokService');
const previewProxy = require('./services/previewProxy');
const QueueManager = require('./services/queueManager');
const WatchlistMonitor = require('./services/watchlistMonitor');

let mainWindow = null;
let queueManager = null;
let watchlistMonitor = null;

function loadBuildInfo() {
  try {
    const p = path.join(__dirname, 'buildInfo.json');
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    }
  } catch (_) {}
  return {
    version: app.getVersion(),
    buildDateDisplay: '',
    dailyBuild: 1,
    buildTag: '',
    label: `Phiên bản ${app.getVersion()}`,
  };
}

function createWindow() {
  const buildInfo = loadBuildInfo();
  const titleSuffix = buildInfo.buildDateDisplay
    ? ` (${buildInfo.buildDateDisplay} #${buildInfo.dailyBuild})`
    : '';
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 940,
    minHeight: 640,
    backgroundColor: '#0b0e14',
    title: `DZ Tiktok Studio${titleSuffix} - Design by Thắng Đại Đế`,
    icon: path.join(__dirname, '..', 'renderer', 'assets', 'app-icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function registerIpc() {
  ipcMain.handle('binaries:check', async () => {
    return await binaries.checkBinaries();
  });

  ipcMain.handle('binaries:update', async () => {
    return await binaries.updateYtdlp();
  });

  ipcMain.handle('settings:get', () => {
    return settingsStore.loadSettings();
  });

  ipcMain.handle('settings:save', (_event, newSettings) => {
    const saved = settingsStore.saveSettings(newSettings);
    if (queueManager) queueManager.pump();
    return saved;
  });

  ipcMain.handle('dialog:pickFolder', async () => {
    const settings = settingsStore.loadSettings();
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn thư mục lưu video TikTok',
      defaultPath: settings.downloadDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('dialog:pickCookieFile', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn file cookies.txt (Netscape format)',
      filters: [{ name: 'Text Files', extensions: ['txt'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('dialog:pickLinksFile', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Nhập danh sách link từ file .txt',
      filters: [{ name: 'Text Files', extensions: ['txt', 'csv'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return fs.readFileSync(res.filePaths[0], 'utf8');
  });

  ipcMain.handle('shell:openFolder', async (_event, folderPath) => {
    const target = folderPath || settingsStore.loadSettings().downloadDir;
    fs.mkdirSync(target, { recursive: true });
    await shell.openPath(target);
    return true;
  });

  ipcMain.handle('shell:showFile', async (_event, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return true;
    }
    const target = settingsStore.loadSettings().downloadDir;
    fs.mkdirSync(target, { recursive: true });
    await shell.openPath(target);
    return false;
  });

  ipcMain.handle('tiktok:inspectUrls', async (_event, text) => {
    const urls = tiktokService.parseUrlsFromText(text);
    const settings = settingsStore.loadSettings();
    const results = [];
    const errors = [];

    for (const url of urls) {
      try {
        if (tiktokService.isChannelUrl(url)) {
          const scanned = await tiktokService.scanChannel(url, 50, settings);
          results.push(...(scanned.videos || []));
        } else {
          const info = await tiktokService.inspectUrl(url, settings);
          results.push(info);
        }
      } catch (err) {
        errors.push({ url, error: err.message });
      }
    }

    return { results, errors };
  });

  ipcMain.handle('tiktok:enqueueFromText', async (_event, { text, format, downloadDir }) => {
    if (!queueManager) return { count: 0, errors: [] };
    const urls = tiktokService.parseUrlsFromText(text);
    const settings = settingsStore.loadSettings();
    const videos = [];
    const errors = [];

    for (const url of urls) {
      if (tiktokService.isChannelUrl(url)) {
        try {
          const scanned = await tiktokService.scanChannel(url, 50, settings);
          videos.push(...(scanned.videos || []));
        } catch (err) {
          errors.push({ url, error: err.message });
        }
      } else {
        videos.push({ url, title: url });
      }
    }

    const count = videos.length ? queueManager.enqueue(videos, format, downloadDir) : 0;
    return { count, errors };
  });

  ipcMain.handle('tiktok:scanChannel', async (_event, { input, limit, dateFilter, preFilter }) => {
    const settings = settingsStore.loadSettings();
    return await tiktokService.scanChannel(
      input,
      limit,
      settings,
      (msg) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('scan:progress', msg);
        }
      },
      preFilter || dateFilter
    );
  });

  ipcMain.handle('tiktok:scanByIds', async (_event, { channelInput, idsText }) => {
    const settings = settingsStore.loadSettings();
    return await tiktokService.scanChannelByIds(channelInput, idsText, settings, (msg) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('scanIds:progress', msg);
      }
    });
  });

  ipcMain.handle('tiktok:enqueueByIds', (_event, { channelInput, idsText, format, downloadDir }) => {
    if (!queueManager) return { count: 0, username: '' };
    const { username, items } = tiktokService.buildChannelIdUrls(channelInput, idsText);
    const count = queueManager.enqueue(items, format, downloadDir);
    return { count, username };
  });

  ipcMain.handle('thumb:fetch', async (_event, candidates) => {
    return await tiktokService.fetchThumbnailDataUrl(candidates);
  });

  ipcMain.handle('tiktok:getPreviewStream', async (_event, videoUrl) => {
    const settings = settingsStore.loadSettings();
    return await tiktokService.getPreviewStream(videoUrl, settings);
  });

  ipcMain.handle('app:getBuildInfo', () => {
    return loadBuildInfo();
  });

  ipcMain.handle('tiktok:searchVideos', async (_event, payload) => {
    return await tiktokService.searchVideos(payload, (msg) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('search:progress', msg);
      }
    });
  });

  ipcMain.handle('watchlist:getState', () => {
    return watchlistMonitor ? watchlistMonitor.getState() : null;
  });

  ipcMain.handle('watchlist:updateConfig', (_event, config) => {
    return watchlistMonitor ? watchlistMonitor.updateConfig(config) : null;
  });

  ipcMain.handle('watchlist:addChannels', async (_event, { channelsInput, keywordsText }) => {
    if (!watchlistMonitor) return null;
    return await watchlistMonitor.addChannels(channelsInput, keywordsText);
  });

  ipcMain.handle('watchlist:updateChannel', (_event, { channelId, updates }) => {
    return watchlistMonitor ? watchlistMonitor.updateChannel(channelId, updates) : null;
  });

  ipcMain.handle('watchlist:removeChannel', (_event, channelId) => {
    return watchlistMonitor ? watchlistMonitor.removeChannel(channelId) : null;
  });

  ipcMain.handle('watchlist:checkNow', async () => {
    return watchlistMonitor ? await watchlistMonitor.checkAllChannels({ manual: true }) : null;
  });

  ipcMain.handle('watchlist:markAllRead', () => {
    return watchlistMonitor ? watchlistMonitor.markAllRead() : null;
  });

  ipcMain.handle('watchlist:clearNotifications', () => {
    return watchlistMonitor ? watchlistMonitor.clearNotifications() : null;
  });

  ipcMain.handle('queue:get', () => {
    return queueManager ? queueManager.getSnapshot() : [];
  });

  ipcMain.handle('queue:enqueue', (_event, { videos, format, downloadDir }) => {
    if (!queueManager) return 0;
    return queueManager.enqueue(videos, format, downloadDir);
  });

  ipcMain.handle('queue:cancel', (_event, queueId) => {
    return queueManager ? queueManager.cancelItem(queueId) : false;
  });

  ipcMain.handle('queue:retry', (_event, queueId) => {
    return queueManager ? queueManager.retryItem(queueId) : false;
  });

  ipcMain.handle('queue:cancelAll', () => {
    if (queueManager) queueManager.cancelAll();
    return true;
  });

  ipcMain.handle('queue:clearFinished', () => {
    if (queueManager) queueManager.clearFinished();
    return true;
  });
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.dzgroup.tiktokstudio');

  queueManager = new QueueManager((snapshot) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('queue:update', snapshot);
    }
  });

  watchlistMonitor = new WatchlistMonitor({
    queueManager,
    onUpdate: (wlState) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('watchlist:update', wlState);
      }
    },
    onNotificationClick: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        mainWindow.webContents.send('app:navigateTab', 'watchlist');
      }
    },
  });

  registerIpc();
  createWindow();
  watchlistMonitor.start();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (watchlistMonitor) watchlistMonitor.stop();
  if (queueManager) queueManager.cancelAll();
  previewProxy.close();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
