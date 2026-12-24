const crypto = require('crypto');
const path = require('path');
const { Notification } = require('electron');
const watchlistStore = require('./watchlistStore');
const settingsStore = require('./settingsStore');
const tiktokService = require('./tiktokService');

function matchVideoKeywords(video, keywords) {
  if (!Array.isArray(keywords) || keywords.length === 0) {
    return { matched: true, matchedKeywords: [] };
  }
  const haystack = String(video?.title || '').toLowerCase();
  const matchedKeywords = [];

  for (const rawKw of keywords) {
    const kw = String(rawKw || '').trim().toLowerCase();
    if (!kw) continue;
    if (kw.startsWith('#')) {
      const tagBody = kw.slice(1);
      if (haystack.includes(kw) || (tagBody && new RegExp(`(^|\\s)#${tagBody.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\b|\\s|$)`, 'i').test(haystack))) {
        matchedKeywords.push(rawKw);
      }
    } else if (haystack.includes(kw)) {
      matchedKeywords.push(rawKw);
    }
  }

  return {
    matched: matchedKeywords.length > 0,
    matchedKeywords,
  };
}

function parseChannelListInput(rawText) {
  const tokens = String(rawText || '')
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const unique = [];
  const seen = new Set();
  for (const token of tokens) {
    try {
      const norm = tiktokService.normalizeChannelInput(token);
      const key = norm.username.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(norm);
      }
    } catch (_) {
      // ignore invalid line
    }
  }
  return unique;
}

class WatchlistMonitor {
  constructor({ onUpdate, onNotificationClick, queueManager }) {
    this.onUpdate = onUpdate;
    this.onNotificationClick = onNotificationClick;
    this.queueManager = queueManager;
    this.timer = null;
    this.isChecking = false;
    this.statusMessage = '';
  }

  getState() {
    const data = watchlistStore.loadWatchlist();
    return {
      ...data,
      isChecking: this.isChecking,
      statusMessage: this.statusMessage,
    };
  }

  emitUpdate() {
    if (this.onUpdate) {
      this.onUpdate(this.getState());
    }
  }

  start() {
    this.restartTimer();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  restartTimer() {
    this.stop();
    const { config } = watchlistStore.loadWatchlist();
    if (!config.enabled) return;
    const intervalMs = Math.max(1, Number(config.intervalMinutes) || 15) * 60 * 1000;
    this.timer = setInterval(() => {
      this.checkAllChannels({ manual: false }).catch((err) => {
        console.error('Watchlist periodic check failed:', err);
      });
    }, intervalMs);
  }

  updateConfig(partialConfig) {
    const data = watchlistStore.loadWatchlist();
    data.config = { ...data.config, ...partialConfig };
    watchlistStore.saveWatchlist(data);
    this.restartTimer();
    this.emitUpdate();
    return this.getState();
  }

  async addChannels(channelsInput, keywordsText) {
    const targets = parseChannelListInput(channelsInput);
    if (!targets.length) {
      throw new Error('Không tìm thấy @username hoặc link kênh TikTok hợp lệ');
    }

    const keywords = watchlistStore.parseKeywordsText(keywordsText);
    const settings = settingsStore.loadSettings();
    const data = watchlistStore.loadWatchlist();
    let addedCount = 0;
    let updatedCount = 0;

    for (const target of targets) {
      const existing = data.channels.find((c) => c.username.toLowerCase() === target.username.toLowerCase());
      if (existing) {
        existing.keywords = keywords;
        existing.active = true;
        updatedCount += 1;
        continue;
      }

      const channelObj = {
        id: crypto.randomUUID(),
        username: target.username,
        url: target.url,
        keywords,
        active: true,
        seenIds: [],
        lastCheckedAt: 0,
        lastError: '',
      };

      try {
        this.statusMessage = `Đang lấy danh sách gốc cho @${target.username}...`;
        this.emitUpdate();
        const baseline = await tiktokService.scanChannel(target.url, 15, settings);
        channelObj.seenIds = (baseline.videos || []).map((v) => String(v.id)).filter(Boolean);
        channelObj.lastCheckedAt = Date.now();
      } catch (err) {
        channelObj.lastError = err.message;
      }

      data.channels.unshift(channelObj);
      addedCount += 1;
    }

    this.statusMessage = '';
    watchlistStore.saveWatchlist(data);
    this.emitUpdate();
    return { addedCount, updatedCount, state: this.getState() };
  }

  updateChannel(channelId, updates) {
    const data = watchlistStore.loadWatchlist();
    const ch = data.channels.find((c) => c.id === channelId);
    if (!ch) return this.getState();

    if (typeof updates.active === 'boolean') ch.active = updates.active;
    if (typeof updates.keywordsText === 'string') {
      ch.keywords = watchlistStore.parseKeywordsText(updates.keywordsText);
    } else if (Array.isArray(updates.keywords)) {
      ch.keywords = updates.keywords;
    }
    watchlistStore.saveWatchlist(data);
    this.emitUpdate();
    return this.getState();
  }

  removeChannel(channelId) {
    const data = watchlistStore.loadWatchlist();
    data.channels = data.channels.filter((c) => c.id !== channelId);
    watchlistStore.saveWatchlist(data);
    this.emitUpdate();
    return this.getState();
  }

  markAllRead() {
    const data = watchlistStore.loadWatchlist();
    for (const n of data.notifications) n.read = true;
    watchlistStore.saveWatchlist(data);
    this.emitUpdate();
    return this.getState();
  }

  clearNotifications() {
    const data = watchlistStore.loadWatchlist();
    data.notifications = [];
    watchlistStore.saveWatchlist(data);
    this.emitUpdate();
    return this.getState();
  }

  showDesktopNotification(channelUsername, video, matchedKeywords) {
    try {
      if (!Notification.isSupported()) return;
      const kwHint = matchedKeywords.length ? ` [Khớp: ${matchedKeywords.join(', ')}]` : '';
      const notif = new Notification({
        title: `🔔 Video mới từ @${channelUsername}${kwHint}`,
        body: video.title || video.url,
        icon: path.join(__dirname, '..', '..', 'renderer', 'assets', 'app-icon.png'),
      });
      notif.on('click', () => {
        if (this.onNotificationClick) this.onNotificationClick();
      });
      notif.show();
    } catch (err) {
      console.error('Desktop notification error:', err);
    }
  }

  async checkAllChannels({ manual = false } = {}) {
    if (this.isChecking) return { newMatchedCount: 0, state: this.getState() };
    const data = watchlistStore.loadWatchlist();
    const activeChannels = data.channels.filter((c) => c.active);
    if (!activeChannels.length) {
      if (manual) {
        this.statusMessage = 'Chưa có kênh nào đang bật theo dõi.';
        this.emitUpdate();
      }
      return { newMatchedCount: 0, state: this.getState() };
    }

    this.isChecking = true;
    let newMatchedCount = 0;
    const settings = settingsStore.loadSettings();

    try {
      for (let i = 0; i < activeChannels.length; i += 1) {
        const ch = activeChannels[i];
        this.statusMessage = `Đang kiểm tra (${i + 1}/${activeChannels.length}) kênh @${ch.username}...`;
        this.emitUpdate();

        try {
          const res = await tiktokService.scanChannel(ch.url, 20, settings);
          const videos = res.videos || [];
          const hadBaseline = Array.isArray(ch.seenIds) && ch.seenIds.length > 0;
          const seenSet = new Set(ch.seenIds || []);
          const freshIds = [];

          for (const v of videos) {
            const vid = String(v.id || '');
            if (!vid) continue;
            freshIds.push(vid);
            if (!hadBaseline || seenSet.has(vid)) continue;

            const { matched, matchedKeywords } = matchVideoKeywords(v, ch.keywords);
            if (matched) {
              newMatchedCount += 1;
              data.notifications.unshift({
                id: crypto.randomUUID(),
                channelUsername: ch.username,
                matchedKeywords,
                video: v,
                detectedAt: Date.now(),
                read: false,
              });
              this.showDesktopNotification(ch.username, v, matchedKeywords);
              if (data.config.autoDownloadMatched && this.queueManager) {
                this.queueManager.enqueue([v], settings.defaultFormat, settings.downloadDir);
              }
            }
          }

          const mergedIds = [...new Set([...freshIds, ...(ch.seenIds || [])])].slice(0, 500);
          ch.seenIds = mergedIds;
          ch.lastCheckedAt = Date.now();
          ch.lastError = '';
        } catch (err) {
          ch.lastCheckedAt = Date.now();
          ch.lastError = err.message;
        }
      }

      data.notifications = data.notifications.slice(0, 100);
      watchlistStore.saveWatchlist(data);
      this.statusMessage =
        newMatchedCount > 0
          ? `Phát hiện ${newMatchedCount} video mới khớp điều kiện!`
          : `Đã kiểm tra ${activeChannels.length} kênh — chưa có video mới khớp điều kiện.`;
    } finally {
      this.isChecking = false;
      this.emitUpdate();
    }

    return { newMatchedCount, state: this.getState() };
  }
}

WatchlistMonitor.matchVideoKeywords = matchVideoKeywords;
WatchlistMonitor.parseChannelListInput = parseChannelListInput;

module.exports = WatchlistMonitor;
