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

function mapTikwmVideo(v, fallbackAuthor = 'unknown') {
  const videoId = String(v.video_id || v.id || '');
  const authorId = v.author?.unique_id || fallbackAuthor;
  return {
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
      nowm_2k: normalizeTikwmUrl(v.hdplay || v.play),
      nowm_1080: normalizeTikwmUrl(v.hdplay || v.play),
      nowm_720: normalizeTikwmUrl(v.play || v.hdplay),
      wm: normalizeTikwmUrl(v.wmplay || v.play),
      mp3: normalizeTikwmUrl(v.music || v.music_info?.play),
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
      collected.push(mapTikwmVideo(v, cleanUser));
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

async function getChallengeInfo(tagName) {
  const clean = String(tagName || '').replace(/^#+/, '').trim();
  if (!clean) return null;
  const endpoint = `${TIKWM_BASE}/api/challenge/info?challenge_name=${encodeURIComponent(clean)}`;
  const json = await scheduleTikwmRequest(() => fetchJsonWithTimeout(endpoint, {}, 20000));
  if (json && json.code === 0 && json.data && json.data.id) {
    return json.data;
  }
  return null;
}

async function searchChallenges(keywords, count = 8) {
  const clean = String(keywords || '').replace(/^#+/, '').trim();
  if (!clean) return [];
  const endpoint = `${TIKWM_BASE}/api/challenge/search?keywords=${encodeURIComponent(clean)}&count=${count}`;
  const json = await scheduleTikwmRequest(() => fetchJsonWithTimeout(endpoint, {}, 20000));
  if (!json || json.code !== 0 || !json.data) return [];
  return Array.isArray(json.data.challenge_list) ? json.data.challenge_list : [];
}

async function fetchChallengePosts(challengeId, limit = 50, onBatch = null) {
  const collected = [];
  let cursor = 0;
  let hasMore = true;
  let pageCount = 0;

  while (hasMore && (limit === 0 || collected.length < limit) && pageCount < 20) {
    const count = limit > 0 ? Math.min(33, limit - collected.length) : 33;
    const endpoint = `${TIKWM_BASE}/api/challenge/posts?challenge_id=${encodeURIComponent(challengeId)}&count=${count}&cursor=${cursor}`;
    const json = await scheduleTikwmRequest(() => fetchJsonWithTimeout(endpoint, {}, 25000));
    if (!json || json.code !== 0 || !json.data) {
      if (collected.length > 0) break;
      throw new Error(json?.msg || 'Không tải được video từ hashtag này');
    }

    const videos = Array.isArray(json.data.videos) ? json.data.videos : [];
    for (const v of videos) {
      collected.push(mapTikwmVideo(v));
    }
    if (onBatch) onBatch(collected.length);

    hasMore = Boolean(json.data.hasMore) && videos.length > 0;
    cursor = json.data.cursor || 0;
    pageCount += 1;
  }

  return limit > 0 ? collected.slice(0, limit) : collected;
}

async function searchVideosByQuery(rawQuery, { mode = 'auto', limit = 50 } = {}, onProgress = null) {
  const query = String(rawQuery || '').trim();
  if (!query) throw new Error('Vui lòng nhập tên video hoặc #hashtag để tìm kiếm');

  const isHashMode = mode === 'hashtag' || (mode === 'auto' && query.startsWith('#'));
  const cleanQuery = query.replace(/^#+/, '').trim();
  const numericLimit = Math.max(1, Number(limit) || 50);

  if (isHashMode) {
    if (onProgress) onProgress(`Đang tra cứu hashtag #${cleanQuery}...`);
    let info = await getChallengeInfo(cleanQuery);
    let matchedTags = await searchChallenges(cleanQuery, 8);
    if (!info && matchedTags.length > 0) {
      info = matchedTags[0];
    }
    if (!info || !info.id) {
      throw new Error(`Không tìm thấy hashtag #${cleanQuery} trên TikTok`);
    }
    if (onProgress) onProgress(`Đang tải danh sách video thuộc #${info.cha_name}...`);
    const videos = await fetchChallengePosts(info.id, numericLimit, (n) => {
      if (onProgress) onProgress(`Đã tìm thấy ${n} video trong #${info.cha_name}...`);
    });
    if (!matchedTags.some((t) => String(t.id) === String(info.id))) {
      matchedTags = [info, ...matchedTags];
    }
    return {
      query,
      resolvedMode: 'hashtag',
      activeTag: info.cha_name,
      matchedTags: matchedTags.slice(0, 8),
      videos,
    };
  }

  if (onProgress) onProgress(`Đang tìm chủ đề & hashtag phù hợp cho "${cleanQuery}"...`);
  let matchedTags = await searchChallenges(cleanQuery, 8);
  if (!matchedTags.length) {
    const compact = cleanQuery.replace(/\s+/g, '');
    const direct = await getChallengeInfo(compact);
    if (direct) matchedTags = [direct];
  }
  if (!matchedTags.length) {
    throw new Error(`Không tìm thấy video nào khớp với "${cleanQuery}"`);
  }

  const seenIds = new Set();
  const collected = [];
  const tagsToFetch = matchedTags.slice(0, 3);
  for (let i = 0; i < tagsToFetch.length && collected.length < numericLimit; i += 1) {
    const tag = tagsToFetch[i];
    const remain = numericLimit - collected.length;
    if (onProgress) onProgress(`Đang lấy video từ #${tag.cha_name} (${collected.length}/${numericLimit})...`);
    try {
      const posts = await fetchChallengePosts(tag.id, Math.min(remain + 10, 40));
      for (const p of posts) {
        if (p.id && !seenIds.has(p.id)) {
          seenIds.add(p.id);
          collected.push(p);
        }
      }
    } catch (_) {
      // continue to next tag
    }
  }

  const tokens = cleanQuery.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
  const scored = collected.map((v) => {
    const hay = `${v.title || ''} ${v.author || ''}`.toLowerCase();
    let score = 0;
    for (const tk of tokens) {
      if (hay.includes(tk)) score += 1;
    }
    return { v, score };
  });
  scored.sort((a, b) => b.score - a.score || (b.v.playCount || 0) - (a.v.playCount || 0));

  return {
    query,
    resolvedMode: 'keyword',
    activeTag: tagsToFetch[0]?.cha_name || cleanQuery,
    matchedTags: matchedTags.slice(0, 8),
    videos: scored.slice(0, numericLimit).map((x) => x.v),
  };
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
  searchChallenges,
  fetchChallengePosts,
  searchVideosByQuery,
  downloadDirectStream,
};
