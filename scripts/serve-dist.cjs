const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
function proxyRequest(req, res, target, general = false) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
  const fail = () => {
    if (res.destroyed) return;
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: { message: general ? '无法连接 API 上游服务，请检查目标地址与网络。' : '无法连接 Ollama 上游服务，请确认 Ollama 已启动及 OLLAMA_TARGET 配置正确。' } }));
  };
  let proxyReq, proxyRes;
  try {
    const upstream = new URL(target);
    if (!['http:', 'https:'].includes(upstream.protocol) || upstream.username || upstream.password || (!general && upstream.search) || upstream.hash) throw new Error('Invalid proxy target');
    const hostname = upstream.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
    const localHost = ['localhost', '127.0.0.1', '::1', '::ffff:7f00:1', '::ffff:127.0.0.1'].includes(hostname);
    const targetPort = Number(upstream.port || (upstream.protocol === 'https:' ? 443 : 80));
    const targetPath = decodeURIComponent(upstream.pathname);
    if (general && localHost && targetPort === req.socket.localPort && /^\/(proxy|ollama)(\/|$)/.test(targetPath)) throw new Error('Self proxy forbidden');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    if (!['GET', 'POST'].includes(req.method)) {
      res.writeHead(405, { Allow: 'GET, POST, OPTIONS' }); res.end(); return;
    }
    const headers = {};
    for (const key of ['content-type', 'authorization', 'accept']) {
      if (req.headers[key] !== undefined) headers[key] = req.headers[key];
    }
    const suffix = (req.url || '/ollama').slice('/ollama'.length);
    const requestPath = general ? upstream.pathname + upstream.search : upstream.pathname.replace(/\/+$/, '') + (suffix.startsWith('/') ? suffix : '/' + suffix);
    // Use a fixed target hostname: even a //path suffix cannot redirect to another host.
    proxyReq = (upstream.protocol === 'https:' ? https : http).request({
      hostname: upstream.hostname.replace(/^\[|\]$/g, ''), port: upstream.port || undefined,
      method: req.method, path: requestPath, headers,
    }, response => {
      proxyRes = response;
      if (res.destroyed) { response.destroy(); return; }
      const hopByHop = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
        ...String(response.headers.connection || '').split(',').map(header => header.trim().toLowerCase())]);
      for (const [key, value] of Object.entries(response.headers)) {
        if (value !== undefined && !key.startsWith('access-control-') && !hopByHop.has(key)) res.setHeader(key, value);
      }
      res.writeHead(response.statusCode || 502);
      res.flushHeaders(); // SSE headers and chunks reach the client without buffering.
      response.on('error', () => res.destroy());
      response.on('aborted', () => res.destroy());
      response.pipe(res);
    });
    proxyReq.on('error', fail);
    req.on('aborted', () => proxyReq.destroy());
    req.on('error', () => proxyReq.destroy());
    res.on('close', () => { proxyRes?.destroy(); proxyReq.destroy(); });
    req.pipe(proxyReq);
  } catch {
    proxyReq?.destroy();
    if (general && !res.headersSent && !res.destroyed) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: '无效代理目标：仅支持 HTTP/HTTPS，禁止认证 URL 和自环代理。' } }));
    } else fail();
  }
}
function createStaticServer(root = path.resolve(__dirname, '../dist'), ollamaTarget = process.env.OLLAMA_TARGET || 'http://127.0.0.1:11434') {
  const inside = (base, target) => target === base || target.startsWith(base + path.sep);
  return http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'baggage, sentry-trace');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const fail = (status, message) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(req.method === 'HEAD' ? undefined : message); };
    const rawPath = (req.url || '/').split(/[?#]/, 1)[0];
    if (rawPath === '/ollama' || rawPath.startsWith('/ollama/')) { proxyRequest(req, res, ollamaTarget); return; }
    if (rawPath === '/proxy' || rawPath.startsWith('/proxy/')) {
      let target = (req.url || '').slice('/proxy/'.length);
      try { if (!/^https?:\/\//i.test(target)) target = decodeURIComponent(target); } catch { target = ''; }
      proxyRequest(req, res, target, true); return;
    }
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    if (!['GET', 'HEAD'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD, OPTIONS'); fail(405, 'Method not allowed'); return; }
    let pathname;
    try { pathname = decodeURIComponent((req.url || '/').split(/[?#]/, 1)[0]); } catch { fail(400, 'Invalid URL'); return; }
    if (!pathname.startsWith('/') || pathname.includes('\0')) { fail(400, 'Invalid path'); return; }
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!inside(root, file)) { fail(404, 'Not found'); return; }
    try {
      const [realRoot, realFile] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(file)]);
      if (!inside(realRoot, realFile)) { fail(404, 'Not found'); return; }
      const stat = await fs.promises.stat(realFile);
      if (!stat.isFile()) { fail(404, 'Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(realFile).toLowerCase()] || 'application/octet-stream', 'Content-Length': stat.size });
      if (req.method === 'HEAD') { res.end(); return; }
      const stream = fs.createReadStream(realFile);
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch { if (!res.headersSent) fail(404, 'Not found'); else res.destroy(); }
  });
}
if (require.main === module) {
  const port = Number(process.env.PORT || 18765);
  if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error('PORT must be an integer between 1 and 65535'); process.exit(1); }
  const server = createStaticServer();
  server.on('error', error => { console.error(`Static server failed: ${error.code || error.message}`); process.exit(1); });
  server.listen(port, '127.0.0.1', () => console.log(`RemNote static server: http://localhost:${port}`));
}
module.exports = { createStaticServer };
