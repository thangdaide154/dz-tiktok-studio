const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function getWatchlistPath() {
  const userData = app ? app.getPath('userData') : process.cwd();
  return path.join(userData, 'watchlist.json');
}

function getDefaultWatchlist() {
  return {
    config: {
      enabled: true,
      intervalMinutes: 15,
      autoDownloadMatched: false,
    },
    channels: [],
    notifications: [],
  };
}

function loadWatchlist() {
  const defaults = getDefaultWatchlist();
  const filePath = getWatchlistPath();
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return {
        config: { ...defaults.config, ...(parsed.config || {}) },
        channels: Array.isArray(parsed.channels) ? parsed.channels : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      };
    }
  } catch (err) {
    console.error('Failed to load watchlist:', err);
  }
  return defaults;
}

function saveWatchlist(data) {
  const defaults = getDefaultWatchlist();
  const normalized = {
    config: {
      ...defaults.config,
      ...(data?.config || {}),
      intervalMinutes: Math.max(1, Number(data?.config?.intervalMinutes) || 15),
    },
    channels: Array.isArray(data?.channels) ? data.channels : [],
    notifications: Array.isArray(data?.notifications) ? data.notifications.slice(0, 100) : [],
  };
  const filePath = getWatchlistPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(normalized, null, 2), 'utf8');
  return normalized;
}

function parseKeywordsText(text) {
  const parts = String(text || '')
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const unique = [];
  const seen = new Set();
  for (const p of parts) {
    const lower = p.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      unique.push(p);
    }
  }
  return unique;
}

module.exports = {
  loadWatchlist,
  saveWatchlist,
  parseKeywordsText,
};
