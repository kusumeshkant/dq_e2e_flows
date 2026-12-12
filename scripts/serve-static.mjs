#!/usr/bin/env node
// Tiny static server for L2 harness pages: node scripts/serve-static.mjs <dir> <port>
// Loopback only. Later WPs serve real `flutter build web` output the same way
// (with SPA fallback to index.html for path URLs).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

const dir = resolve(process.argv[2] ?? 'fixtures/web');
const port = Number(process.argv[3] ?? 8080);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm' };

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
  let file = join(dir, path || 'index.html');
  if (!file.startsWith(dir)) { res.writeHead(403).end(); return; }
  try {
    let body;
    try { body = await readFile(file); } catch { file = join(dir, 'index.html'); body = await readFile(file); }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
  } catch { res.writeHead(404).end('not found'); }
}).listen(port, '127.0.0.1', () => console.log(`[serve] ${dir} on http://localhost:${port}`));
