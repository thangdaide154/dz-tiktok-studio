const http = require('http');
const crypto = require('crypto');
const { Readable } = require('stream');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

class PreviewProxy {
  constructor() {
    this.server = null;
    this.port = 0;
    this.streams = new Map(); // token -> { url, headers, createdAt }
  }

  async ensureStarted() {
    if (this.server && this.port > 0) {
      return this.port;
    }

    this.server = http.createServer((req, res) => this.handleRequest(req, res));

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address();
        this.port = addr && typeof addr === 'object' ? addr.port : 0;
        resolve();
      });
    });

    return this.port;
  }

  registerStream(url, headers = {}) {
    if (!url) return null;
    const now = Date.now();
    for (const [k, v] of this.streams.entries()) {
      if (now - v.createdAt > 30 * 60 * 1000) {
        this.streams.delete(k);
      }
    }

    const token = crypto.randomBytes(12).toString('hex');
    this.streams.set(token, { url, headers, createdAt: now });
    return `http://127.0.0.1:${this.port}/stream/${token}`;
  }

  async handleRequest(req, res) {
    const match = String(req.url || '').match(/^\/stream\/([a-f0-9]+)/i);
    if (!match) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const entry = this.streams.get(match[1]);
    if (!entry) {
      res.writeHead(404);
      res.end('Stream expired');
      return;
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const forwardHeaders = {
      'User-Agent': DEFAULT_UA,
      ...(entry.headers || {}),
    };
    if (req.headers.range) {
      forwardHeaders.Range = req.headers.range;
    }

    try {
      const upstream = await fetch(entry.url, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: forwardHeaders,
        signal: controller.signal,
      });

      const responseHeaders = {
        'Content-Type': upstream.headers.get('content-type') || 'video/mp4',
        'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
        'Cache-Control': 'no-store',
      };

      const contentLen = upstream.headers.get('content-length');
      if (contentLen) responseHeaders['Content-Length'] = contentLen;

      const contentRange = upstream.headers.get('content-range');
      if (contentRange) responseHeaders['Content-Range'] = contentRange;

      res.writeHead(upstream.status, responseHeaders);

      if (req.method === 'HEAD' || !upstream.body) {
        res.end();
        return;
      }

      const readable = Readable.fromWeb(upstream.body);
      readable.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.destroy();
      });
      readable.pipe(res);
    } catch (err) {
      if (err.name === 'AbortError') return;
      if (!res.headersSent) {
        res.writeHead(502);
      }
      res.end(err.message || 'Upstream stream error');
    }
  }

  close() {
    if (this.server) {
      try {
        this.server.close();
      } catch (_) {}
      this.server = null;
      this.port = 0;
    }
    this.streams.clear();
  }
}

module.exports = new PreviewProxy();
