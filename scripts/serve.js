'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.webm': 'video/webm' };
function createServer() {
  return http.createServer((req, res) => {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
    let requestPath;
    try { requestPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400); res.end(); return; }
    if (requestPath === '/') { res.writeHead(302, { Location: '/renderer/index.html' }); res.end(); return; }
    const relative = requestPath.slice(1);
    if (!/^(renderer|assets|shared)\//.test(relative) || relative.includes('..') || relative.includes('\\') || relative.includes('\0')) { res.writeHead(403); res.end(); return; }
    const file = path.resolve(ROOT, relative);
    if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end(); return; }
    fs.stat(file, (error, stat) => {
      if (error || !stat.isFile()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      if (req.method === 'HEAD') { res.end(); return; }
      const stream = fs.createReadStream(file); stream.on('error', () => res.destroy()); stream.pipe(res);
    });
  });
}
if (require.main === module) createServer().listen(4173, '127.0.0.1', () => console.log('Oráculo demo: http://127.0.0.1:4173 (Ctrl+C para encerrar)'));
module.exports = { createServer };
