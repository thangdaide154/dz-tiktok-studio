const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const TIKWM_BASE = 'https://www.tikwm.com';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let tikwmQueue = Promise.resolve();
let lastTikwmCallAt = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function scheduleTikwmRequest(fn) {
  const run = async () => {
    const elapsed = Date.now() - lastTikwmCallAt;
    if (elapsed < 1150) {
      await sleep(1150 - elapsed);
    }
    try {
      return await fn();
    } finally {
      lastTikwmCallAt = Date.now();
    }
  };
  const next = tikwmQueue.then(run, run);
  tikwmQueue = next.catch(() => {});
  return next;
}

function sanitizeFileName(name) {
  return String(name || 'tiktok_video')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

function normalizeTikwmUrl(rawUrl) {
  if (!rawUrl) return null;
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  return `${TIKWM_BASE}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} từ fallback API`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchVideoInfo(videoUrl) {
  const endpoint = `${TIKWM_BASE}/api/?url=${encodeURIComponent(videoUrl)}&hd=1`;
  let lastErr = null;
  let json = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      json = await scheduleTikwmRequest(() => fetchJsonWithTimeout(endpoint));
      if (json && json.code === 0 && json.data) {
        break;
      }
      lastErr = new Error(json?.msg || 'Không lấy được thông tin video qua TikWM API');
    } catch (err) {
      lastErr = err;
    }
    await sleep(1400);
  }

  if (!json || json.code !== 0 || !json.data) {
    throw lastErr || new Error('Không lấy được thông tin video qua TikWM API');
  }

  const d = json.data;
  const authorId = d.author?.unique_id || 'unknown';
  return {
    id: String(d.id || Date.now()),
    url: videoUrl,
    title: d.title || `TikTok ${d.id}`,
    author: authorId,
    authorName: d.author?.nickname || authorId,
    duration: Number(d.duration) || 0,
    thumbnail: normalizeTikwmUrl(d.cover || d.origin_cover),
    fallbackThumbnail: normalizeTikwmUrl(d.origin_cover),
    thumbCandidates: [normalizeTikwmUrl(d.cover), normalizeTikwmUrl(d.origin_cover)].filter(Boolean),
    uploadTimestamp: Number(d.create_time) || 0,
    playCount: d.play_count || 0,
    diggCount: d.digg_count || 0,
    source: 'tikwm',
    directUrls: {
      nowm: normalizeTikwmUrl(d.hdplay || d.play),
      nowm_2k: normalizeTikwmUrl(d.hdplay || d.play),
      nowm_1080: normalizeTikwmUrl(d.hdplay || d.play),
      nowm_720: normalizeTikwmUrl(d.play || d.hdplay),
      wm: normalizeTikwmUrl(d.wmplay || d.play),
      mp3: normalizeTikwmUrl(d.music || d.music_info?.play),
    },
  };
}

async function fetchUserPosts(username, limit = 50, onBatch = null) {
  const cleanUser = String(username || '').replace(/^@+/, '').trim();
  if (!cleanUser) {
    throw new Error('Tên tài khoản TikTok không hợp lệ');
  }

  const collected = [];
  let cursor = 0;
  let hasMore = true;
  let pageCount = 0;

  while (hasMore && (limit === 0 || collected.length < limit) && pageCount < 30) {
    const count = limit > 0 ? Math.min(33, limit - collected.length) : 33;
    const endpoint = `${TIKWM_BASE}/api/user/posts?unique_id=${encodeURIComponent(cleanUser)}&count=${count}&cursor=${cursor}`;
    const json = await fetchJsonWithTimeout(endpoint, {}, 25000);
    if (!json || json.code !== 0 || !json.data) {
      if (collected.length > 0) break;
      throw new Error(json?.msg || `Không quét được kênh @${cleanUser} qua fallback API`);
    }

    const videos = Array.isArray(json.data.videos) ? json.data.videos : [];
    for (const v of videos) {
      const videoId = String(v.video_id || v.id || '');
      const authorId = v.author?.unique_id || cleanUser;
      collected.push({
        id: videoId,
        url: `https://www.tiktok.com/@${authorId}/video/${videoId}`,
        title: v.title || `TikTok ${videoId}`,
        author: authorId,
        authorName: v.author?.nickname || authorId,
        duration: Number(v.duration) || 0,
        thumbnail: normalizeTikwmUrl(v.cover || v.origin_cover),
        fallbackThumbnail: normalizeTikwmUrl(v.origin_cover),
        thumbCandidates: [normalizeTikwmUrl(v.cover), normalizeTikwmUrl(v.origin_cover)].filter(Boolean),
        uploadTimestamp: Number(v.create_time) || 0,
        playCount: v.play_count || 0,
        diggCount: v.digg_count || 0,
        source: 'tikwm',
        directUrls: {
          nowm: normalizeTikwmUrl(v.hdplay || v.play),
          wm: normalizeTikwmUrl(v.wmplay || v.play),
          mp3: normalizeTikwmUrl(v.music || v.music_info?.play),
        },
      });
    }

    if (onBatch) {
      onBatch(collected.length);
    }

    hasMore = Boolean(json.data.hasMore);
    cursor = json.data.cursor || 0;
    pageCount += 1;

    if (hasMore && (limit === 0 || collected.length < limit)) {
      await sleep(1100);
    }
  }

  return limit > 0 ? collected.slice(0, limit) : collected;
}

async function downloadDirectStream(directUrl, destPath, { signal, onProgress } = {}) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tempPath = `${destPath}.part`;

  const res = await fetch(directUrl, {
    signal,
    headers: { 'User-Agent': USER_AGENT },
  });

  if (!res.ok || !res.body) {
    throw new Error(`Tải stream thất bại (HTTP ${res.status})`);
  }

  const totalBytes = Number(res.headers.get('content-length')) || 0;
  let downloadedBytes = 0;
  let lastEmit = 0;

  const nodeStream = Readable.fromWeb(res.body);
  nodeStream.on('data', (chunk) => {
    downloadedBytes += chunk.length;
    const now = Date.now();
    if (onProgress && (now - lastEmit > 200 || downloadedBytes === totalBytes)) {
      lastEmit = now;
      const percent = totalBytes > 0 ? Math.min(100, (downloadedBytes / totalBytes) * 100) : 0;
      onProgress({
        percent: Number(percent.toFixed(1)),
        downloadedBytes,
        totalBytes,
        speed: '',
        eta: '',
      });
    }
  });

  try {
    await pipeline(nodeStream, fs.createWriteStream(tempPath), { signal });
    if (fs.existsSync(destPath)) {
      fs.unlinkSync(destPath);
    }
    fs.renameSync(tempPath, destPath);
    return destPath;
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch (_) {}
    }
    throw err;
  }
}

module.exports = {
  sanitizeFileName,
  fetchVideoInfo,
  fetchUserPosts,
  downloadDirectStream,
};
