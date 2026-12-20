// 本地预览服务：只做静态文件 + 一组只读 mock API，方便肉眼验证前端 UI。
//
// 用途：不需要 wrangler / D1 就能打开站点各页面看布局、动画与交互。
// 限制：不模拟登录、写入、真实 D1 数据；/api/* 一律返回 {} 或空列表，
//       因此首页的「新增」列表为空、页面底部按钮多为禁用，这是预期行为。
//
// 用法：node tests/preview-server.mjs [端口]    默认 8788
// 然后浏览器打开 http://127.0.0.1:8788/

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..');
const PORT = Number(process.argv[2]) || 8788;
const HOST = '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

let pagesCache = null;
function readPages() {
  if (pagesCache) return pagesCache;
  try {
    pagesCache = JSON.parse(fs.readFileSync(path.join(SITE, 'json', 'pages.json'), 'utf8'));
  } catch (e) {
    pagesCache = [];
  }
  return pagesCache;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function handleApi(req, res, url) {
  const p = url.pathname;
  if (p === '/api/account/bootstrap') return sendJson(res, 200, { user: null });
  if (p === '/api/meta/roles') {
    return sendJson(res, 200, {
      roles: {
        activeUserIds: [], activeUsernames: [], usernamesById: {}, idsByUsername: {},
        avatars: {}, avatarsById: {}, owners: [], admins: [], formerOwners: [],
        ownersById: [], adminsById: [], formerOwnersById: [],
      },
    });
  }
  if (p === '/api/page') {
    const pages = readPages();
    const wanted = url.searchParams.get('path');
    if (wanted) {
      const rec = pages.find((x) => x.path === wanted || x.path === wanted.replace(/\.html?$/i, '.html')) || null;
      return sendJson(res, 200, { page: rec });
    }
    return sendJson(res, 200, { pages });
  }
  if (p === '/api/page/version') return sendJson(res, 200, { version: 'preview', changed: false });
  if (p === '/api/meta/site-stats') return sendJson(res, 200, { pages: 0, users: 0, comments: 0, themes: 0 });
  if (p === '/api/meta/themes') return sendJson(res, 200, { themes: [] });
  if (p === '/api/search') return sendJson(res, 200, { results: [] });
  if (p === '/api/downloads') return sendJson(res, 200, { downloads: [] });
  if (p === '/api/draft') return sendJson(res, 200, { drafts: [] });
  return sendJson(res, 200, {});
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://' + HOST);
  } catch (e) {
    res.writeHead(400); res.end('bad request'); return;
  }
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);

  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch (e) {
    res.writeHead(400); res.end('bad request'); return;
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  if (!/\.[a-z0-9]+$/i.test(rel)) rel = rel.replace(/\/$/, '') + '.html';

  const file = path.resolve(SITE, '.' + rel);
  if (!file.startsWith(SITE + path.sep) && file !== SITE) {
    res.writeHead(403); res.end('forbidden'); return;
  }
  let stat = null;
  try { stat = fs.statSync(file); } catch (e) { stat = null; }
  if (!stat || !stat.isFile()) {
    // 与线上 404 行为对齐：存在 404.html 时返回它，状态码仍为 404。
    const notFound = path.join(SITE, '404.html');
    if (fs.existsSync(notFound)) {
      res.writeHead(404, { 'Content-Type': MIME['.html'] });
      fs.createReadStream(notFound).pipe(res);
    } else {
      res.writeHead(404, { 'Content-Type': MIME['.txt'] });
      res.end('Not Found');
    }
    return;
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log("Face's World 本地预览已启动: http://" + HOST + ':' + PORT + '/');
  console.log('静态文件来自: ' + SITE);
  console.log('API 为只读 mock（不连 D1）；按 Ctrl+C 停止。');
});