const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { getYtdlpPath, getFfmpegPath } = require('./binaries');
const fallbackApi = require('./fallbackApi');
const previewProxy = require('./previewProxy');

function isChannelUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return false;
  if (/^@?[a-zA-Z0-9._]+$/.test(raw)) return true;
  try {
    const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    if (!/tiktok\.com$/i.test(parsed.hostname)) return false;
    return /^\/@[a-zA-Z0-9._]+\/?$/.test(parsed.pathname);
  } catch (_) {
    return false;
  }
}

function normalizeChannelInput(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('Vui lòng nhập @username hoặc link kênh TikTok');

  if (/^@?[a-zA-Z0-9._]+$/.test(raw)) {
    const username = raw.replace(/^@+/, '');
    return {
      username,
      url: `https://www.tiktok.com/@${username}`,
    };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
  } catch (_) {
    throw new Error('Link kênh hoặc @username không hợp lệ');
  }

  const match = parsedUrl.pathname.match(/\/@([a-zA-Z0-9._]+)/);
  if (!match) {
    throw new Error('Không nhận diện được @username từ link kênh TikTok này');
  }

  const username = match[1];
  return {
    username,
    url: `https://www.tiktok.com/@${username}`,
  };
}

function parseUrlsFromText(text) {
  const lines = String(text || '')
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const unique = [];
  const seen = new Set();
  for (const line of lines) {
    const urlMatch = line.match(/https?:\/\/[^\s]+/i);
    const candidate = urlMatch ? urlMatch[0] : line;
    if (!seen.has(candidate)) {
      seen.add(candidate);
      unique.push(candidate);
    }
  }
  return unique;
}

function parseIdsFromText(text) {
  const tokens = String(text || '')
    .split(/[\r\n,;\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const unique = [];
  const seen = new Set();
  for (const token of tokens) {
    const videoMatch = token.match(/\/video\/(\d{8,25})/);
    const idMatch = videoMatch ? videoMatch[1] : token.match(/^(\d{8,25})$/)?.[1];
    if (idMatch && !seen.has(idMatch)) {
      seen.add(idMatch);
      unique.push(idMatch);
    }
  }
  return unique;
}

function buildChannelIdUrls(channelInput, idsText) {
  const { username } = normalizeChannelInput(channelInput);
  const ids = parseIdsFromText(idsText);
  if (!ids.length) {
    throw new Error('Không tìm thấy ID video hợp lệ (mỗi ID là dãy số TikTok)');
  }
  return {
    username,
    items: ids.map((id) => ({
      id,
      author: username,
      authorName: username,
      title: `TikTok @${username} [${id}]`,
      url: `https://www.tiktok.com/@${username}/video/${id}`,
    })),
  };
}

async function scanChannelByIds(channelInput, idsText, settings, onProgress = null) {
  const { username, items } = buildChannelIdUrls(channelInput, idsText);
  const results = new Array(items.length);
  const errors = [];
  let completed = 0;
  let nextIdx = 0;
  const workerCount = Math.min(3, items.length);

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      const target = items[idx];
      try {
        const info = await inspectUrl(target.url, settings);
        results[idx] = {
          ...info,
          author: info.author && !/^\d+$/.test(info.author) ? info.author : username,
        };
      } catch (err) {
        errors.push({ id: target.id, url: target.url, error: err.message });
      } finally {
        completed += 1;
        if (onProgress) {
          onProgress(`Đang quét ${completed}/${items.length} ID trên kênh @${username}...`);
        }
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return {
    username,
    results: results.filter(Boolean),
    errors,
  };
}

function buildCookieArgs(settings) {
  if (!settings || settings.cookieMode === 'none') return [];
  if (settings.cookieMode === 'chrome') return ['--cookies-from-browser', 'chrome'];
  if (settings.cookieMode === 'edge') return ['--cookies-from-browser', 'edge'];
  if (settings.cookieMode === 'file' && settings.cookieFilePath && fs.existsSync(settings.cookieFilePath)) {
    return ['--cookies', settings.cookieFilePath];
  }
  return [];
}

function killProcessTree(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32' && child.pid) {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    try {
      child.kill('SIGTERM');
    } catch (_) {}
  }
}

function runYtdlpJson(args, timeoutMs = 60000) {
  const ytdlpPath = getYtdlpPath();
  if (!fs.existsSync(ytdlpPath)) {
    return Promise.reject(new Error(`Không tìm thấy yt-dlp.exe tại ${ytdlpPath}`));
  }

  return new Promise((resolve, reject) => {
    const child = spawn(ytdlpPath, args, {
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      killProcessTree(child);
      reject(new Error('Quá thời gian chờ phản hồi từ yt-dlp'));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error(stderr.trim() || `yt-dlp thoát với mã ${code}`));
      }
      try {
        const parsed = JSON.parse(stdout);
        resolve(parsed);
      } catch (err) {
        reject(new Error(`Không đọc được JSON từ yt-dlp: ${err.message}`));
      }
    });
  });
}

function runYtdlpStreamEntries(args, { idleTimeoutMs = 90000, onEntry = null } = {}) {
  const ytdlpPath = getYtdlpPath();
  if (!fs.existsSync(ytdlpPath)) {
    return Promise.reject(new Error(`Không tìm thấy yt-dlp.exe tại ${ytdlpPath}`));
  }

  return new Promise((resolve, reject) => {
    const child = spawn(ytdlpPath, args, {
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
    });

    const entries = [];
    let lineBuf = '';
    let stderr = '';
    let timedOut = false;
    let stoppedEarly = false;
    let settled = false;

    let timer = null;
    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child);
      }, idleTimeoutMs);
    };
    resetTimer();

    const processLine = (line) => {
      if (stoppedEarly) return;
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('{')) return;
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed) {
          entries.push(parsed);
          if (onEntry) {
            const shouldContinue = onEntry(entries.length, parsed);
            if (shouldContinue === false) {
              stoppedEarly = true;
              if (timer) clearTimeout(timer);
              killProcessTree(child);
            }
          }
        }
      } catch (_) {
        // ignore non-json/truncated line
      }
    };

    child.stdout.on('data', (chunk) => {
      resetTimer();
      lineBuf += chunk.toString('utf8');
      const parts = lineBuf.split(/\r?\n/);
      lineBuf = parts.pop() || '';
      for (const p of parts) processLine(p);
    });

    child.stderr.on('data', (chunk) => {
      resetTimer();
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (entries.length > 0) {
        return resolve({ entries, partialError: stoppedEarly ? null : err.message });
      }
      reject(err);
    });

    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (lineBuf) processLine(lineBuf);
      if (settled) return;
      settled = true;

      if (entries.length > 0) {
        const errMsg = stoppedEarly
          ? null
          : timedOut
          ? 'Hết thời gian chờ trang tiếp theo (đã giữ lại các video đã quét)'
          : code !== 0
          ? stderr.trim() || `yt-dlp dừng ở mã ${code}`
          : null;
        return resolve({ entries, partialError: errMsg });
      }

      if (timedOut) {
        return reject(new Error('Quá thời gian chờ phản hồi từ yt-dlp'));
      }
      reject(new Error(stderr.trim() || `yt-dlp thoát với mã ${code}`));
    });
  });
}

function resolveUploadTimestamp(entry, id) {
  const directTs = Number(entry?.timestamp) || Number(entry?.release_timestamp) || 0;
  if (directTs > 0) return directTs;

  const ud = String(entry?.upload_date || '').trim();
  if (/^\d{8}$/.test(ud)) {
    const y = Number(ud.slice(0, 4));
    const m = Number(ud.slice(4, 6)) - 1;
    const d = Number(ud.slice(6, 8));
    const ms = Date.UTC(y, m, d);
    if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
  }

  if (/^\d{10,25}$/.test(String(id || ''))) {
    try {
      const ts = Number(BigInt(id) >> 32n);
      if (ts > 1400000000 && ts < 2500000000) return ts;
    } catch (_) {}
  }
  return 0;
}

function mapYtdlpEntry(entry, fallbackAuthor = '') {
  const id = String(entry.id || entry.display_id || '');
  let url = entry.webpage_url || entry.url || '';
  const urlHandleMatch = String(url).match(/\/@([a-zA-Z0-9._]+)/);
  const handleFromUrl = urlHandleMatch ? urlHandleMatch[1] : '';

  const nonNumericCandidate = [
    fallbackAuthor,
    handleFromUrl,
    entry.uploader,
    entry.channel,
    entry.creator,
    entry.uploader_id,
  ]
    .map((v) => String(v || '').replace(/^@+/, '').trim())
    .find((v) => v && !/^\d+$/.test(v));

  const author = nonNumericCandidate || String(entry.uploader_id || 'unknown').replace(/^@+/, '');

  if (url && !/^https?:\/\//i.test(url) && id && author) {
    url = `https://www.tiktok.com/@${author}/video/${id}`;
  } else if (!url && id && author) {
    url = `https://www.tiktok.com/@${author}/video/${id}`;
  }

  let thumbnail = null;
  let fallbackThumbnail = null;
  const thumbCandidates = [];
  const seenThumbs = new Set();
  const pushThumb = (u) => {
    if (u && !seenThumbs.has(u)) {
      seenThumbs.add(u);
      thumbCandidates.push(u);
    }
  };

  if (Array.isArray(entry.thumbnails) && entry.thumbnails.length > 0) {
    const byPriority = ['cover', 'originCover', 'dynamicCover'];
    for (const idName of byPriority) {
      const found = entry.thumbnails.find((t) => t && t.id === idName && t.url);
      if (found) pushThumb(found.url);
    }
    for (const t of entry.thumbnails) {
      if (t && t.url) pushThumb(t.url);
    }
  }
  pushThumb(entry.thumbnail);

  thumbnail = thumbCandidates[0] || null;
  fallbackThumbnail = thumbCandidates[1] || null;

  return {
    id,
    url,
    title: entry.title || entry.fulltitle || entry.description || `TikTok ${id}`,
    author,
    authorName: entry.uploader || entry.channel || author,
    duration: Number(entry.duration) || 0,
    thumbnail,
    fallbackThumbnail,
    thumbCandidates,
    uploadTimestamp: resolveUploadTimestamp(entry, id),
    playCount: Number(entry.view_count) || 0,
    diggCount: Number(entry.like_count) || 0,
    source: 'yt-dlp',
  };
}

async function inspectUrl(videoUrl, settings) {
  const args = [
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    '--encoding',
    'utf-8',
    ...buildCookieArgs(settings),
    videoUrl,
  ];

  try {
    const data = await runYtdlpJson(args, 45000);
    return mapYtdlpEntry(data);
  } catch (ytdlpErr) {
    if (settings?.useFallbackApi) {
      return await fallbackApi.fetchVideoInfo(videoUrl);
    }
    throw ytdlpErr;
  }
}

function matchesDateRange(uploadTimestamp, startTs, endTs) {
  if (!startTs && !endTs) return true;
  if (!uploadTimestamp || uploadTimestamp <= 0) return false;
  if (startTs > 0 && uploadTimestamp < startTs) return false;
  if (endTs > 0 && uploadTimestamp > endTs) return false;
  return true;
}

async function scanChannel(channelInput, limit = 50, settings, onProgress = null, preFilter = null) {
  const { username, url } = normalizeChannelInput(channelInput);
  const startTs = Number(preFilter?.startTs) || 0;
  const endTs = Number(preFilter?.endTs) || 0;
  const hasDateFilter = startTs > 0 || endTs > 0;
  const hasPreFilter = fallbackApi.hasActivePreFilter(preFilter);

  const args = [
    '--lazy-playlist',
    '--flat-playlist',
    '--dump-json',
    '--ignore-errors',
    '--no-warnings',
    '--encoding',
    'utf-8',
    ...buildCookieArgs(settings),
  ];

  const numericLimit = Number(limit) || 0;
  if (!hasPreFilter && numericLimit > 0) {
    args.push('--playlist-end', String(numericLimit));
  }
  args.push(url);

  if (onProgress) onProgress(`Đang quét kênh @${username} bằng yt-dlp...`);

  try {
    const matchedVideos = [];
    let consecutiveOlderCount = 0;

    const { entries, partialError } = await runYtdlpStreamEntries(args, {
      idleTimeoutMs: 90000,
      onEntry: (count, rawEntry) => {
        const mapped = mapYtdlpEntry(rawEntry, username);
        if (mapped && mapped.url) {
          if (!hasPreFilter || fallbackApi.matchesVideoPreFilter(mapped, preFilter)) {
            matchedVideos.push(mapped);
            if (numericLimit > 0 && matchedVideos.length >= numericLimit) {
              return false;
            }
          }

          // Skip pinned videos (first 3 items) before checking early-stop cutoff
          if (startTs > 0 && count > 3 && mapped.uploadTimestamp > 0) {
            if (mapped.uploadTimestamp < startTs) {
              consecutiveOlderCount += 1;
              if (consecutiveOlderCount >= 15) {
                return false;
              }
            } else {
              consecutiveOlderCount = 0;
            }
          }
        }

        if (onProgress && (count === 1 || count % 25 === 0)) {
          onProgress(
            hasPreFilter
              ? `Đang quét kênh @${username}... đã duyệt ${count} video (khớp bộ lọc: ${matchedVideos.length})`
              : `Đang quét kênh @${username}... đã lấy ${count} video`
          );
        }
        return true;
      },
    });

    if (matchedVideos.length > 0) {
      return {
        username,
        engine: 'yt-dlp',
        partialError: partialError || null,
        videos: numericLimit > 0 ? matchedVideos.slice(0, numericLimit) : matchedVideos,
      };
    }

    if (entries.length > 0 && hasPreFilter) {
      return {
        username,
        engine: 'yt-dlp',
        partialError: null,
        videos: [],
        emptyReason: 'Không có video nào khớp bộ lọc trước khi quét.',
      };
    }

    throw new Error(partialError || `yt-dlp không tìm thấy video nào trên kênh @${username}`);
  } catch (ytdlpErr) {
    if (!settings?.useFallbackApi) {
      throw ytdlpErr;
    }
    if (onProgress) {
      onProgress(`yt-dlp gặp trở ngại (${ytdlpErr.message.slice(0, 60)}), chuyển sang Fallback API...`);
    }
    try {
      const rawVideos = await fallbackApi.fetchUserPosts(username, hasPreFilter ? 0 : numericLimit, (count) => {
        if (onProgress) onProgress(`Đang quét qua Fallback API... đã thấy ${count} video`);
      });
      const filtered = hasPreFilter
        ? rawVideos.filter((v) => fallbackApi.matchesVideoPreFilter(v, preFilter))
        : rawVideos;
      return {
        username,
        engine: 'tikwm',
        videos: numericLimit > 0 ? filtered.slice(0, numericLimit) : filtered,
        emptyReason:
          filtered.length === 0 && hasPreFilter ? 'Không có video nào khớp bộ lọc trước khi quét.' : undefined,
      };
    } catch (fallbackErr) {
      throw new Error(`yt-dlp: ${ytdlpErr.message.slice(0, 120)} | Fallback API: ${fallbackErr.message}`);
    }
  }
}

function resolveTargetFolder(task, settings) {
  const baseDir = task.downloadDir || settings.downloadDir;
  if (settings.createAuthorSubfolder && task.author && task.author !== 'unknown') {
    const safeAuthor = fallbackApi.sanitizeFileName(task.author).replace(/^@+/, '');
    return path.join(baseDir, `@${safeAuthor}`);
  }
  return baseDir;
}

const RESOLUTION_MAP = {
  nowm_2k: '1440',
  nowm_1080: '1080',
  nowm_720: '720',
};

function buildYtdlpDownloadArgs(task, targetDir, settings) {
  const ffmpegPath = getFfmpegPath();
  const format = task.format || settings.defaultFormat || 'nowm';
  const args = [
    '--newline',
    '--progress',
    '--no-playlist',
    '--no-warnings',
    '--windows-filenames',
    '--encoding',
    'utf-8',
    '--print',
    'after_move:filepath',
    ...buildCookieArgs(settings),
  ];

  if (settings.skipExisting) {
    args.push('--no-overwrites');
  }

  if (ffmpegPath) {
    args.push('--ffmpeg-location', path.dirname(ffmpegPath));
  }

  if (format === 'mp3') {
    if (!ffmpegPath) {
      throw new Error('Cần FFmpeg để trích xuất âm thanh MP3');
    }
    args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
  } else if (format === 'wm') {
    args.push('-f', 'best[vcodec!=none][format_id*=download]/best[vcodec!=none]');
    args.push('--merge-output-format', 'mp4');
  } else {
    // 'nowm' / 'nowm_2k' / 'nowm_1080' / 'nowm_720': require video+audio, avoid watermarked download_addr
    args.push(
      '-f',
      'best[vcodec!=none][acodec!=none][format_id!*=download]/bv*[vcodec!=none][format_id!*=download]+ba/best[vcodec!=none]'
    );
    const targetRes = RESOLUTION_MAP[format];
    if (targetRes) {
      args.push('-S', `res:${targetRes}`);
    }
    args.push('--merge-output-format', 'mp4');
  }

  const outputTemplate = path.join(targetDir, '%(uploader,creator|tiktok)s - %(title).70B [%(id)s].%(ext)s');
  args.push('-o', outputTemplate);
  args.push(task.url);
  return args;
}

function verifyFileHasVideoStream(filePath) {
  const ffmpegPath = getFfmpegPath();
  if (!ffmpegPath || !filePath || !fs.existsSync(filePath)) return Promise.resolve(true);

  const ext = path.extname(filePath).toLowerCase();
  if (['.mp3', '.m4a', '.aac', '.opus', '.wav', '.ogg'].includes(ext)) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    execFile(ffmpegPath, ['-i', filePath], { timeout: 10000, windowsHide: true }, (_err, _stdout, stderr) => {
      const info = String(stderr || '');
      resolve(/Stream\s+#\d+:\d+.*Video:/i.test(info));
    });
  });
}

function downloadWithYtdlp(task, targetDir, settings, callbacks, cancelToken) {
  const ytdlpPath = getYtdlpPath();
  if (!fs.existsSync(ytdlpPath)) {
    return Promise.reject(new Error(`Không tìm thấy yt-dlp.exe tại ${ytdlpPath}`));
  }

  let args;
  try {
    args = buildYtdlpDownloadArgs(task, targetDir, settings);
  } catch (err) {
    return Promise.reject(err);
  }

  return new Promise((resolve, reject) => {
    const child = spawn(ytdlpPath, args, {
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
    });

    cancelToken.onCancel = () => {
      killProcessTree(child);
    };

    if (cancelToken.cancelled) {
      killProcessTree(child);
      return reject(new Error('CANCELLED'));
    }

    let stderrBuf = '';
    let finalFilePath = null;
    let lineBuf = '';

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      const progMatch = trimmed.match(
        /\[download\]\s+(\d+(?:\.\d+)?)%(?:\s+of\s+~?\s*([^\s]+))?(?:\s+at\s+([^\s]+))?(?:\s+ETA\s+([^\s]+))?/
      );
      if (progMatch) {
        callbacks.onProgress?.({
          percent: Math.min(100, parseFloat(progMatch[1]) || 0),
          totalSize: progMatch[2] || '',
          speed: progMatch[3] || '',
          eta: progMatch[4] || '',
        });
        return;
      }

      if (trimmed.includes('has already been downloaded')) {
        callbacks.onProgress?.({ percent: 100, speed: '', eta: '' });
      }

      if (/^[a-zA-Z]:\\/.test(trimmed) || trimmed.startsWith('\\\\')) {
        if (fs.existsSync(trimmed)) {
          finalFilePath = trimmed;
        }
      }
    };

    child.stdout.on('data', (chunk) => {
      lineBuf += chunk.toString('utf8');
      const parts = lineBuf.split(/\r?\n|\r/);
      lineBuf = parts.pop() || '';
      for (const p of parts) handleLine(p);
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => reject(err));

    child.on('close', async (code) => {
      if (lineBuf) handleLine(lineBuf);
      if (cancelToken.cancelled) {
        return reject(new Error('CANCELLED'));
      }
      if (code === 0) {
        const format = task.format || settings.defaultFormat || 'nowm';
        if (format !== 'mp3' && finalFilePath && fs.existsSync(finalFilePath)) {
          const hasVideo = await verifyFileHasVideoStream(finalFilePath);
          if (!hasVideo) {
            try {
              fs.unlinkSync(finalFilePath);
            } catch (_) {}
            return reject(new Error('File từ yt-dlp không có phần hình (chỉ có âm thanh)'));
          }
        }
        return resolve({
          filePath: finalFilePath,
          engine: 'yt-dlp',
        });
      }
      reject(new Error(stderrBuf.trim() || `yt-dlp lỗi (mã ${code})`));
    });
  });
}

async function downloadWithFallback(task, targetDir, settings, callbacks, cancelToken) {
  const format = task.format || settings.defaultFormat || 'nowm';
  let info = task.directUrls ? task : null;
  if (!info || !info.directUrls || !info.directUrls[format]) {
    info = await fallbackApi.fetchVideoInfo(task.url);
  }

  const directUrl = info.directUrls?.[format] || info.directUrls?.nowm || info.directUrls?.wm;
  if (!directUrl) {
    throw new Error('Không tìm thấy link tải trực tiếp từ Fallback API');
  }

  const ext = format === 'mp3' ? 'mp3' : 'mp4';
  const safeAuthor = fallbackApi.sanitizeFileName(info.author || task.author || 'tiktok');
  const safeTitle = fallbackApi.sanitizeFileName(info.title || task.title || `video_${info.id}`);
  const safeId = fallbackApi.sanitizeFileName(info.id || task.id || Date.now());
  const fileName = `${safeAuthor} - ${safeTitle} [${safeId}].${ext}`;
  const destPath = path.join(targetDir, fileName);

  if (settings.skipExisting && fs.existsSync(destPath)) {
    callbacks.onProgress?.({ percent: 100, speed: '', eta: '' });
    return { filePath: destPath, engine: 'tikwm (đã có)' };
  }

  const controller = new AbortController();
  cancelToken.onCancel = () => controller.abort();
  if (cancelToken.cancelled) {
    controller.abort();
    throw new Error('CANCELLED');
  }

  try {
    await fallbackApi.downloadDirectStream(directUrl, destPath, {
      signal: controller.signal,
      onProgress: (p) => callbacks.onProgress?.(p),
    });
    return {
      filePath: destPath,
      engine: 'tikwm',
    };
  } catch (err) {
    if (cancelToken.cancelled || err.name === 'AbortError') {
      throw new Error('CANCELLED');
    }
    throw err;
  }
}

async function downloadTask(task, settings, callbacks, cancelToken) {
  const targetDir = resolveTargetFolder(task, settings);
  fs.mkdirSync(targetDir, { recursive: true });

  try {
    return await downloadWithYtdlp(task, targetDir, settings, callbacks, cancelToken);
  } catch (ytdlpErr) {
    if (ytdlpErr.message === 'CANCELLED' || cancelToken.cancelled) {
      throw ytdlpErr;
    }
    if (!settings.useFallbackApi) {
      throw ytdlpErr;
    }
    callbacks.onStatusText?.('Thử lại qua Fallback API...');
    return await downloadWithFallback(task, targetDir, settings, callbacks, cancelToken);
  }
}

let activeThumbFetches = 0;
const thumbWaitQueue = [];

function acquireThumbSlot() {
  if (activeThumbFetches < 6) {
    activeThumbFetches += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => thumbWaitQueue.push(resolve));
}

function releaseThumbSlot() {
  activeThumbFetches = Math.max(0, activeThumbFetches - 1);
  const next = thumbWaitQueue.shift();
  if (next) {
    activeThumbFetches += 1;
    next();
  }
}

async function fetchThumbnailDataUrl(candidates) {
  const urls = Array.isArray(candidates) ? candidates.filter((u) => /^https?:\/\//i.test(String(u))) : [];
  if (!urls.length) return null;

  await acquireThumbSlot();
  try {
    for (let pass = 0; pass < 2; pass += 1) {
      if (pass > 0) {
        await new Promise((r) => setTimeout(r, 500));
      }
      for (const u of urls) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const res = await fetch(u, {
            signal: controller.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Referer: 'https://www.tiktok.com/',
              Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            },
          });
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (res.ok && ct.startsWith('image/')) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > 0) {
              return `data:${ct.split(';')[0]};base64,${buf.toString('base64')}`;
            }
          }
        } catch (_) {
          // try next candidate
        } finally {
          clearTimeout(timer);
        }
      }
    }
    return null;
  } finally {
    releaseThumbSlot();
  }
}

const previewCache = new Map(); // videoUrl -> { data, cachedAt }

function formatCookieHeader(rawCookies) {
  if (!rawCookies) return '';
  const skipKeys = new Set(['domain', 'path', 'expires', 'max-age', 'samesite', 'secure', 'httponly', 'priority']);
  const pairs = [];
  for (const part of String(rawCookies).split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!key || skipKeys.has(key.toLowerCase())) continue;
    pairs.push(trimmed);
  }
  return pairs.join('; ');
}

async function getPreviewStream(videoUrl, settings) {
  const cached = previewCache.get(videoUrl);
  if (cached && Date.now() - cached.cachedAt < 10 * 60 * 1000) {
    return cached.data;
  }

  await previewProxy.ensureStarted();

  let primary = null;
  let secondary = null;
  let lastError = null;

  // 1. Try TikWM first for instant (~1s) H.264 preview (supports both normal & shop-cart videos)
  if (settings?.useFallbackApi !== false) {
    try {
      const tw = await fallbackApi.fetchVideoInfo(videoUrl);
      const sdUrl = tw.directUrls?.nowm_720 || tw.directUrls?.nowm;
      const hdUrl = tw.directUrls?.nowm;
      if (sdUrl) {
        primary = {
          url: sdUrl,
          headers: {},
          engine: 'tikwm',
          title: tw.title || '',
          duration: tw.duration || 0,
          playCount: tw.playCount || 0,
          diggCount: tw.diggCount || 0,
        };
        if (hdUrl && hdUrl !== sdUrl) {
          secondary = { url: hdUrl, headers: {}, engine: 'tikwm-hd' };
        }
      }
    } catch (err) {
      lastError = err;
    }
  }

  // 2. Fallback to yt-dlp (with properly formatted Cookie header) if TikWM unavailable
  if (!primary) {
    const args = [
      '--dump-single-json',
      '--no-playlist',
      '--no-warnings',
      '--encoding',
      'utf-8',
      '-f',
      'best[vcodec^=avc][acodec!=none][format_id!*=download]/best[vcodec!=none][acodec!=none][format_id!*=download]/best[vcodec!=none]',
      ...buildCookieArgs(settings),
      videoUrl,
    ];
    try {
      const info = await runYtdlpJson(args, 30000);
      if (info && info.url) {
        const headers = { ...(info.http_headers || {}) };
        const cookieHdr = formatCookieHeader(info.cookies);
        if (cookieHdr && !headers.Cookie && !headers.cookie) {
          headers.Cookie = cookieHdr;
        }
        primary = {
          url: info.url,
          headers,
          engine: 'yt-dlp',
          title: info.title || info.fulltitle || '',
          duration: Number(info.duration) || 0,
          playCount: Number(info.view_count) || 0,
          diggCount: Number(info.like_count) || 0,
        };
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (!primary) {
    throw lastError || new Error('Không lấy được link phát video xem trước');
  }

  const streamUrl = previewProxy.registerStream(primary.url, primary.headers);
  const fallbackStreamUrl = secondary ? previewProxy.registerStream(secondary.url, secondary.headers) : null;

  const result = {
    streamUrl,
    fallbackStreamUrl,
    engine: primary.engine,
    title: primary.title,
    duration: primary.duration,
    playCount: primary.playCount,
    diggCount: primary.diggCount,
  };

  previewCache.set(videoUrl, { data: result, cachedAt: Date.now() });
  return result;
}

async function searchVideos({ query, mode = 'auto', limit = 50, preFilter = null }, onProgress = null) {
  return await fallbackApi.searchVideosByQuery(query, { mode, limit, preFilter }, onProgress);
}

module.exports = {
  isChannelUrl,
  normalizeChannelInput,
  parseUrlsFromText,
  parseIdsFromText,
  buildChannelIdUrls,
  scanChannelByIds,
  inspectUrl,
  scanChannel,
  searchVideos,
  downloadTask,
  fetchThumbnailDataUrl,
  getPreviewStream,
};
