const crypto = require('crypto');
const tiktokService = require('./tiktokService');
const settingsStore = require('./settingsStore');

class QueueManager {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.items = [];
    this.activeTokens = new Map(); // id -> { cancelled, onCancel }
    this.runningCount = 0;
  }

  getSnapshot() {
    return this.items.map((item) => ({ ...item }));
  }

  emitUpdate() {
    if (this.onUpdate) {
      this.onUpdate(this.getSnapshot());
    }
  }

  enqueue(videos, format, downloadDir = null) {
    const settings = settingsStore.loadSettings();
    const chosenFormat = format || settings.defaultFormat || 'nowm';
    const targetBaseDir = downloadDir || settings.downloadDir;
    const added = [];

    for (const v of videos) {
      const id = crypto.randomUUID();
      const item = {
        queueId: id,
        id: v.id || '',
        url: v.url,
        title: v.title || v.url,
        author: v.author || 'unknown',
        authorName: v.authorName || v.author || 'unknown',
        duration: v.duration || 0,
        thumbnail: v.thumbnail || null,
        fallbackThumbnail: v.fallbackThumbnail || null,
        thumbCandidates: Array.isArray(v.thumbCandidates) ? v.thumbCandidates : null,
        directUrls: v.directUrls || null,
        format: chosenFormat,
        downloadDir: targetBaseDir,
        status: 'queued', // 'queued' | 'downloading' | 'done' | 'error' | 'cancelled'
        statusText: 'Đang chờ...',
        percent: 0,
        speed: '',
        eta: '',
        filePath: null,
        engine: '',
        error: null,
        createdAt: Date.now(),
      };
      this.items.unshift(item);
      added.push(item);
    }

    this.emitUpdate();
    this.pump();
    return added.length;
  }

  pump() {
    const settings = settingsStore.loadSettings();
    const maxConcurrency = Math.min(5, Math.max(1, Number(settings.concurrency) || 3));

    while (this.runningCount < maxConcurrency) {
      // Pick oldest queued item (items are unshifted so newest is at index 0)
      const next = [...this.items].reverse().find((i) => i.status === 'queued');
      if (!next) break;
      this.startItem(next, settings);
    }
  }

  async startItem(item, settings) {
    this.runningCount += 1;
    item.status = 'downloading';
    item.statusText = 'Đang kết nối...';
    item.percent = 0;
    item.error = null;
    item.speed = '';
    item.eta = '';

    const cancelToken = {
      cancelled: false,
      onCancel: null,
    };
    this.activeTokens.set(item.queueId, cancelToken);
    this.emitUpdate();

    try {
      const result = await tiktokService.downloadTask(
        item,
        settings,
        {
          onProgress: (p) => {
            if (cancelToken.cancelled) return;
            item.percent = p.percent ?? item.percent;
            item.speed = p.speed || '';
            item.eta = p.eta || '';
            item.statusText = `Đang tải ${item.percent}%`;
            this.emitUpdate();
          },
          onStatusText: (text) => {
            if (cancelToken.cancelled) return;
            item.statusText = text;
            this.emitUpdate();
          },
        },
        cancelToken
      );

      item.status = 'done';
      item.percent = 100;
      item.speed = '';
      item.eta = '';
      item.filePath = result.filePath || null;
      item.engine = result.engine || '';
      item.statusText = 'Hoàn thành';
    } catch (err) {
      if (cancelToken.cancelled || err.message === 'CANCELLED') {
        item.status = 'cancelled';
        item.statusText = 'Đã hủy';
        item.speed = '';
        item.eta = '';
      } else {
        item.status = 'error';
        item.error = err.message || 'Lỗi không xác định';
        item.statusText = 'Thất bại';
        item.speed = '';
        item.eta = '';
      }
    } finally {
      this.activeTokens.delete(item.queueId);
      this.runningCount = Math.max(0, this.runningCount - 1);
      this.emitUpdate();
      this.pump();
    }
  }

  cancelItem(queueId) {
    const item = this.items.find((i) => i.queueId === queueId);
    if (!item) return false;

    if (item.status === 'queued') {
      item.status = 'cancelled';
      item.statusText = 'Đã hủy';
      this.emitUpdate();
      return true;
    }

    if (item.status === 'downloading') {
      const token = this.activeTokens.get(queueId);
      if (token) {
        token.cancelled = true;
        if (token.onCancel) token.onCancel();
      }
      return true;
    }
    return false;
  }

  retryItem(queueId) {
    const item = this.items.find((i) => i.queueId === queueId);
    if (!item || (item.status !== 'error' && item.status !== 'cancelled')) return false;
    item.status = 'queued';
    item.statusText = 'Đang chờ tải lại...';
    item.percent = 0;
    item.error = null;
    this.emitUpdate();
    this.pump();
    return true;
  }

  cancelAll() {
    for (const item of this.items) {
      if (item.status === 'queued') {
        item.status = 'cancelled';
        item.statusText = 'Đã hủy';
      } else if (item.status === 'downloading') {
        const token = this.activeTokens.get(item.queueId);
        if (token) {
          token.cancelled = true;
          if (token.onCancel) token.onCancel();
        }
      }
    }
    this.emitUpdate();
  }

  clearFinished() {
    this.items = this.items.filter((i) => i.status === 'queued' || i.status === 'downloading');
    this.emitUpdate();
  }
}

module.exports = QueueManager;
