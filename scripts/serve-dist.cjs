const http = require('http');
const fs = require('fs');
const path = require('path');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
function createStaticServer(root = path.resolve(__dirname, '../dist')) {
  const inside = (base, target) => target === base || target.startsWith(base + path.sep);
  return http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'baggage, sentry-trace');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const fail = (status, message) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(req.method === 'HEAD' ? undefined : message); };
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
