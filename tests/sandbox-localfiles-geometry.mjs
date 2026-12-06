// 精确测量站内图片页的网格布局，确认是否溢出/重叠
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
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};
const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(req.url.split('?')[0]);
  if (rel === '/') rel = '/sandbox/local--files.html';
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

const IMGS = [
  { name: '地球.webp', url: '/local--files/地球.webp', size: 3390928, uploaderId: 1, uploaderName: 'A_weixiao' },
  {
    name: 'Face_s_World板式头图.png',
    url: '/local--files/Face_s_World板式头图.png',
    size: 5090,
    uploaderId: 1,
    uploaderName: 'A_weixiao',
  },
  {
    name: '月之明-海上生明月板式头图.jpg',
    url: '/local--files/月之明-海上生明月板式头图.jpg',
    size: 1258945,
    uploaderId: null,
    uploaderName: null,
  },
  {
    name: '月之明-海上生明月板式背景图.png',
    url: '/local--files/月之明-海上生明月板式背景图.png',
    size: 4262670,
    uploaderId: null,
    uploaderName: null,
  },
];

const browser = await chromium.launch({
  channel: 'msedge',
  args: ['--host-resolver-rules=MAP *.facesworld.test 127.0.0.1'],
});

for (const [label, w, h] of [
  ['desktop-1280', 1280, 900],
  ['desktop-1024', 1024, 900],
  ['mobile-390', 390, 844],
]) {
  const p = await browser.newPage({ viewport: { width: w, height: h } });
  await p.route('**/api/**', (route) => {
    const u = new URL(route.request().url()).pathname;
    const json = (o) => route.fulfill({ json: o });
    if (u === '/api/account/bootstrap')
      return json({ user: { id: 1, username: 'A_weixiao', is_owner: true, is_admin: true } });
    if (u === '/api/meta/roles')
      return json({
        roles: {
          activeUserIds: [1], activeUsernames: ['A_weixiao'], usernamesById: { 1: 'A_weixiao' },
          idsByUsername: { A_weixiao: 1 }, avatars: {}, owners: ['A_weixiao'], admins: [],
          formerOwners: [], avatarsById: {}, ownersById: [1], adminsById: [], formerOwnersById: [],
        },
      });
    if (u === '/api/page/local--files') return json({ files: IMGS });
    return json({});
  });
  await p.goto(`http://sandbox.facesworld.test:${port}/sandbox/local--files.html`, {
    waitUntil: 'load',
  });
  await p.waitForTimeout(1200);

  const m = await p.evaluate(() => {
    const r = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), bottom: Math.round(b.bottom), right: Math.round(b.right) };
    };
    const cards = [...document.querySelectorAll('.lf-item, .lf-card, .lf-preview')].map((el) => {
      const b = el.getBoundingClientRect();
      const img = el.querySelector('img');
      return {
        cls: el.className,
        x: Math.round(b.x), y: Math.round(b.y),
        w: Math.round(b.width), h: Math.round(b.height),
        bottom: Math.round(b.bottom), right: Math.round(b.right),
        hasImg: !!img,
        imgH: img ? Math.round(img.getBoundingClientRect().height) : 0,
      };
    });
    return {
      grid: r('#lfGrid, .lf-grid'),
      region: r('.region-content'),
      actions: r('.page-actions, .reuse-card'),
      footer: r('.site-footer'),
      cards,
      scrollH: document.body.scrollHeight,
    };
  });

  console.log(`\n=== ${label} ===`);
  console.log('  region   ', JSON.stringify(m.region));
  console.log('  grid     ', JSON.stringify(m.grid));
  console.log('  actions  ', JSON.stringify(m.actions));
  console.log('  footer   ', JSON.stringify(m.footer));
  console.log('  卡片数    ', m.cards.length);
  m.cards.forEach((c, i) =>
    console.log(`    #${i} ${c.cls} ${c.w}x${c.h} @${c.x},${c.y} bottom=${c.bottom} imgH=${c.imgH}`),
  );

  // 溢出判断：卡片底边是否超过 region 底边
  if (m.region) {
    const over = m.cards.filter((c) => c.bottom > m.region.bottom + 1);
    console.log('  超出 region 的卡片:', over.length);
    if (over.length) over.forEach((c) => console.log('    ⚠️', c.cls, 'bottom', c.bottom, '> region', m.region.bottom));
  }
  // 卡片是否与工具卡片区重叠
  if (m.actions) {
    const overlap = m.cards.filter((c) => c.bottom > m.actions.y && c.y < m.actions.bottom);
    console.log('  与工具卡片区重叠的卡片:', overlap.length);
    if (overlap.length) {
      overlap.forEach((c) =>
        console.log('    ⚠️', c.cls, `y=${c.y}..${c.bottom} 工具区 y=${m.actions.y}..${m.actions.bottom}`),
      );
    }
  }

  await p.close();
}

await browser.close();
server.close();
