const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { app } = require('electron');

function getBinDir() {
  if (app && app.isPackaged) {
    return path.join(process.resourcesPath, 'bin');
  }
  return path.join(__dirname, '..', '..', '..', 'bin');
}

function getYtdlpPath() {
  return path.join(getBinDir(), 'yt-dlp.exe');
}

function getFfmpegPath() {
  try {
    let ffmpegPath = require('ffmpeg-static');
    if (ffmpegPath && ffmpegPath.includes('app.asar') && !ffmpegPath.includes('app.asar.unpacked')) {
      ffmpegPath = ffmpegPath.replace('app.asar', 'app.asar.unpacked');
    }
    if (ffmpegPath && fs.existsSync(ffmpegPath)) {
      return ffmpegPath;
    }
  } catch (_) {
    // ignore if ffmpeg-static is unavailable
  }
  const localFfmpeg = path.join(getBinDir(), 'ffmpeg.exe');
  if (fs.existsSync(localFfmpeg)) {
    return localFfmpeg;
  }
  return null;
}

function runExecFile(binPath, args, timeout = 15000) {
  return new Promise((resolve, reject) => {
    execFile(binPath, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        return reject(new Error(stderr || err.message));
      }
      resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

async function checkBinaries() {
  const ytdlpPath = getYtdlpPath();
  const ffmpegPath = getFfmpegPath();

  const status = {
    ytdlp: { exists: fs.existsSync(ytdlpPath), path: ytdlpPath, version: null },
    ffmpeg: { exists: Boolean(ffmpegPath && fs.existsSync(ffmpegPath)), path: ffmpegPath, version: null },
  };

  if (status.ytdlp.exists) {
    try {
      const res = await runExecFile(ytdlpPath, ['--version'], 10000);
      status.ytdlp.version = res.stdout.split(/\r?\n/)[0];
    } catch (_) {
      status.ytdlp.version = 'unknown';
    }
  }

  if (status.ffmpeg.exists) {
    try {
      const res = await runExecFile(ffmpegPath, ['-version'], 10000);
      const firstLine = res.stdout.split(/\r?\n/)[0] || '';
      const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
      status.ffmpeg.version = match ? match[1] : 'installed';
    } catch (_) {
      status.ffmpeg.version = 'installed';
    }
  }

  return status;
}

async function updateYtdlp() {
  const ytdlpPath = getYtdlpPath();
  if (!fs.existsSync(ytdlpPath)) {
    throw new Error(`Không tìm thấy yt-dlp.exe tại: ${ytdlpPath}`);
  }
  const res = await runExecFile(ytdlpPath, ['-U'], 120000);
  const status = await checkBinaries();
  return {
    output: res.stdout || res.stderr || 'Đã kiểm tra cập nhật yt-dlp.',
    version: status.ytdlp.version,
  };
}

module.exports = {
  getBinDir,
  getYtdlpPath,
  getFfmpegPath,
  checkBinaries,
  updateYtdlp,
};
