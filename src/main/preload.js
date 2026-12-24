const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  checkBinaries: () => ipcRenderer.invoke('binaries:check'),
  updateYtdlp: () => ipcRenderer.invoke('binaries:update'),
  getBuildInfo: () => ipcRenderer.invoke('app:getBuildInfo'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),

  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  pickCookieFile: () => ipcRenderer.invoke('dialog:pickCookieFile'),
  pickLinksFile: () => ipcRenderer.invoke('dialog:pickLinksFile'),

  openFolder: (folderPath) => ipcRenderer.invoke('shell:openFolder', folderPath),
  showFileInFolder: (filePath) => ipcRenderer.invoke('shell:showFile', filePath),

  inspectUrls: (text) => ipcRenderer.invoke('tiktok:inspectUrls', text),
  enqueueFromText: (payload) => ipcRenderer.invoke('tiktok:enqueueFromText', payload),
  scanChannel: (payload) => ipcRenderer.invoke('tiktok:scanChannel', payload),
  scanByIds: (payload) => ipcRenderer.invoke('tiktok:scanByIds', payload),
  enqueueByIds: (payload) => ipcRenderer.invoke('tiktok:enqueueByIds', payload),
  fetchThumbnail: (candidates) => ipcRenderer.invoke('thumb:fetch', candidates),
  getPreviewStream: (videoUrl) => ipcRenderer.invoke('tiktok:getPreviewStream', videoUrl),
  searchVideos: (payload) => ipcRenderer.invoke('tiktok:searchVideos', payload),

  getWatchlistState: () => ipcRenderer.invoke('watchlist:getState'),
  updateWatchlistConfig: (config) => ipcRenderer.invoke('watchlist:updateConfig', config),
  addWatchlistChannels: (payload) => ipcRenderer.invoke('watchlist:addChannels', payload),
  updateWatchlistChannel: (payload) => ipcRenderer.invoke('watchlist:updateChannel', payload),
  removeWatchlistChannel: (channelId) => ipcRenderer.invoke('watchlist:removeChannel', channelId),
  checkWatchlistNow: () => ipcRenderer.invoke('watchlist:checkNow'),
  markWatchlistRead: () => ipcRenderer.invoke('watchlist:markAllRead'),
  clearWatchlistNotifications: () => ipcRenderer.invoke('watchlist:clearNotifications'),

  getQueue: () => ipcRenderer.invoke('queue:get'),
  enqueue: (payload) => ipcRenderer.invoke('queue:enqueue', payload),
  cancelQueueItem: (queueId) => ipcRenderer.invoke('queue:cancel', queueId),
  retryQueueItem: (queueId) => ipcRenderer.invoke('queue:retry', queueId),
  cancelAllQueue: () => ipcRenderer.invoke('queue:cancelAll'),
  clearFinishedQueue: () => ipcRenderer.invoke('queue:clearFinished'),

  onQueueUpdate: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('queue:update', listener);
    return () => ipcRenderer.removeListener('queue:update', listener);
  },
  onScanProgress: (callback) => {
    const listener = (_event, msg) => callback(msg);
    ipcRenderer.on('scan:progress', listener);
    return () => ipcRenderer.removeListener('scan:progress', listener);
  },
  onScanIdsProgress: (callback) => {
    const listener = (_event, msg) => callback(msg);
    ipcRenderer.on('scanIds:progress', listener);
    return () => ipcRenderer.removeListener('scanIds:progress', listener);
  },
  onSearchProgress: (callback) => {
    const listener = (_event, msg) => callback(msg);
    ipcRenderer.on('search:progress', listener);
    return () => ipcRenderer.removeListener('search:progress', listener);
  },
  onWatchlistUpdate: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('watchlist:update', listener);
    return () => ipcRenderer.removeListener('watchlist:update', listener);
  },
  onNavigateTab: (callback) => {
    const listener = (_event, tabId) => callback(tabId);
    ipcRenderer.on('app:navigateTab', listener);
    return () => ipcRenderer.removeListener('app:navigateTab', listener);
  },
});
