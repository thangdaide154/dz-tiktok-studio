const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function getDefaultSettings() {
  const videosDir = app ? app.getPath('videos') : path.join(process.env.USERPROFILE || 'C:\\', 'Videos');
  return {
    downloadDir: path.join(videosDir, 'TikDown Studio'),
    askDownloadDirBeforeStart: true,
    createAuthorSubfolder: true,
    defaultFormat: 'nowm', // 'nowm' | 'wm' | 'mp3'
    concurrency: 3,
    useFallbackApi: true,
    cookieMode: 'none', // 'none' | 'chrome' | 'edge' | 'file'
    cookieFilePath: '',
    skipExisting: true,
  };
}

function getSettingsPath() {
  const userData = app ? app.getPath('userData') : process.cwd();
  return path.join(userData, 'settings.json');
}

function loadSettings() {
  const defaults = getDefaultSettings();
  const settingsPath = getSettingsPath();
  try {
    if (fs.existsSync(settingsPath)) {
      const raw = fs.readFileSync(settingsPath, 'utf8');
      const parsed = JSON.parse(raw);
      return { ...defaults, ...parsed };
    }
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
  return defaults;
}

function saveSettings(newSettings) {
  const current = loadSettings();
  const merged = { ...current, ...newSettings };
  merged.concurrency = Math.min(5, Math.max(1, Number(merged.concurrency) || 3));
  const settingsPath = getSettingsPath();
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

module.exports = {
  getDefaultSettings,
  loadSettings,
  saveSettings,
};
