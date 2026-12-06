// 精确测量沙盒站的几何尺寸，供 UI 文档引用
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SITE = path.resolve('E:/GitHub/facesworld');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};
const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(req.url.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/sandbox/index.html';
  if (!/\.[a-z0-9]+$/i.test(rel)) rel += '.html';
  const f = path.join(SITE, rel);
  if (!f.startsWith(SITE) || !fs.existsSync(f)) {
    res.writeHead(404);
    res.end('nf');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const browser = await chromium.launch({
  channel: 'msedge',
  args: ['--host-resolver-rules=MAP *.facesworld.test 127.0.0.1'],
});

const LOGGED_IN = {
  user: { id: 1, username: 'A_weixiao', is_owner: true, is_admin: true, avatar_url: null, tab_size: 2 },
  emailPenaltyStage: 0,
};

async function probe(width, height, page) {
  const p = await browser.newPage({ viewport: { width, height } });
  await p.route('**/api/**', (route) => {
    const u = new URL(route.request().url()).pathname;
    const json = (o) => route.fulfill({ json: o });
    if (u === '/api/account/bootstrap') return json(LOGGED_IN);
    if (u === '/api/meta/roles')
      return json({
        roles: {
          activeUserIds: [1], activeUsernames: ['A_weixiao'], usernamesById: { 1: 'A_weixiao' },
          idsByUsername: { A_weixiao: 1 }, avatars: {}, owners: ['A_weixiao'], admins: [],
          formerOwners: [], avatarsById: {}, ownersById: [1], adminsById: [], formerOwnersById: [],
        },
      });
    if (u === '/api/meta/sandbox-stats')
      return json({ my: { drafts: { total: 3, revision: 2, pending: 1, ready: 0 }, published: 5 }, recent: [] });
    if (u === '/api/meta/themes') return json({ themes: [] });
    if (u === '/api/draft') return json([]);
    return json({});
  });
  await p.goto(`http://sandbox.facesworld.test:${port}${page}`, { waitUntil: 'load' });
  await p.waitForTimeout(700);

  const m = await p.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        x: Math.round(r.x), y: Math.round(r.y),
        w: Math.round(r.width), h: Math.round(r.height),
        right: Math.round(r.right),
        fontSize: cs.fontSize, lineHeight: cs.lineHeight,
        color: cs.color, bg: cs.backgroundColor,
        fontWeight: cs.fontWeight, letterSpacing: cs.letterSpacing,
        textAlign: cs.textAlign, borderRadius: cs.borderRadius,
        border: cs.border, padding: cs.padding,
      };
    };
    const docW = document.documentElement.clientWidth;
    // 页头标题是否溢出容器
    const h1 = document.querySelector('.site-header h1');
    const h1r = h1 ? h1.getBoundingClientRect() : null;
    return {
      docW,
      bodyScrollW: document.body.scrollWidth,
      horizontalOverflow: document.body.scrollWidth > docW + 1,
      header: box('.site-header'),
      headerH1: box('.site-header h1'),
      headerH1Text: h1 ? h1.innerText : null,
      h1Clipped: h1r ? h1r.right > docW + 1 || h1r.left < -1 : null,
      subtitle: box('.site-header .subtitle'),
      accountArea: box('.account-area'),
      sidebar: box('.left-sidebar'),
      sideCollapsed: document.documentElement.classList.contains('sidebar-collapsed'),
      toggle: box('.sidebar-toggle'),
      wrapper: box('.wiki-wrapper'),
      main: box('main'),
      region: box('.region-content'),
      footer: box('.site-footer'),
      h1Page: box('.region-content h1'),
      hero: box('.sb-home-hero'),
    };
  });

  await p.close();
  return m;
}

const out = {};
for (const [name, w, h, page] of [
  ['desktop-1280', 1280, 900, '/sandbox/index.html'],
  ['desktop-1440', 1440, 900, '/sandbox/index.html'],
  ['desktop-1024', 1024, 900, '/sandbox/index.html'],
  ['mobile-390', 390, 844, '/sandbox/index.html'],
]) {
  out[name] = await probe(w, h, page);
}

await browser.close();
server.close();

fs.writeFileSync('E:/GitHub/_ab_check/sandbox-ui/geometry.json', JSON.stringify(out, null, 2), 'utf8');

for (const [k, v] of Object.entries(out)) {
  console.log(`\n=== ${k} (docW=${v.docW}, scrollW=${v.bodyScrollW}, 横向溢出=${v.horizontalOverflow}) ===`);
  console.log('  header   ', v.header && `${v.header.w}x${v.header.h} @${v.header.y}`);
  console.log('  h1       ', v.headerH1 && `${v.headerH1.w}x${v.headerH1.h} font=${v.headerH1.fontSize} ls=${v.headerH1.letterSpacing} 贴边=${v.h1Clipped}`);
  console.log('  h1 text  ', JSON.stringify(v.headerH1Text));
  console.log('  subtitle ', v.subtitle && `${v.subtitle.w}x${v.subtitle.h} font=${v.subtitle.fontSize}`);
  console.log('  sidebar  ', v.sidebar && `${v.sidebar.w}x${v.sidebar.h} 折叠=${v.sideCollapsed}`);
  console.log('  toggle   ', v.toggle && `${v.toggle.w}x${v.toggle.h} @${v.toggle.x},${v.toggle.y}`);
  console.log('  main     ', v.main && `${v.main.w}x${v.main.h}`);
  console.log('  region   ', v.region && `${v.region.w}x${v.region.h}`);
}
