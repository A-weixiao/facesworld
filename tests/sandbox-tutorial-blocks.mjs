// 按块级元素转录创作者教程，保留原文与层级结构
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
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};
const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(req.url.split('?')[0]);
  if (rel === '/') rel = '/sandbox/tutorial.html';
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
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.route('**/api/**', (route) => {
  const u = new URL(route.request().url()).pathname;
  if (u === '/api/account/bootstrap') return route.fulfill({ json: { user: null } });
  if (u === '/api/meta/roles') return route.fulfill({ json: { roles: null } });
  return route.fulfill({ json: {} });
});
await page.goto(`http://sandbox.facesworld.test:${port}/sandbox/tutorial.html`, {
  waitUntil: 'load',
});
await page.waitForTimeout(1000);

const blocks = await page.evaluate(() => {
  const root = document.querySelector('.region-content');
  if (!root) return [];

  const BLOCK_SEL = 'h1,h2,h3,h4,h5,h6,p,li,pre,summary,th,td,dt,dd,blockquote,figcaption';
  const out = [];

  // 只取"最内层"块：如果一个块里还套着块，只取最内层
  const all = [...root.querySelectorAll(BLOCK_SEL)];
  const isInsideBlock = (el) => {
    let p = el.parentElement;
    while (p && p !== root) {
      if (p.matches(BLOCK_SEL)) return true;
      p = p.parentElement;
    }
    return false;
  };

  for (const el of all) {
    // 跳过工具卡片与版权块
    if (el.closest('.page-actions, .reuse-card, #fw-license-root')) continue;

    const inner = isInsideBlock(el);
    const tag = el.tagName.toLowerCase();

    // pre 里的内容是代码，单独取 textContent（保留换行）
    if (tag === 'pre') {
      const code = el.textContent.replace(/\s+$/, '');
      out.push({ kind: 'code', level: 0, text: code });
      continue;
    }

    const text = el.innerText.replace(/\s+/g, ' ').trim();
    if (!text) continue;

    if (/^h[1-6]$/.test(tag)) {
      out.push({ kind: tag, level: Number(tag[1]), text });
    } else if (tag === 'li') {
      // 内层 li 加缩进标记
      out.push({ kind: 'li', level: inner ? 1 : 0, text });
    } else if (tag === 'summary') {
      out.push({ kind: 'summary', level: 0, text });
    } else if (tag === 'p' || tag === 'blockquote' || tag === 'figcaption') {
      out.push({ kind: 'p', level: 0, text });
    } else if (tag === 'th' || tag === 'td') {
      out.push({ kind: tag, level: 0, text });
    } else {
      out.push({ kind: 'text', level: 0, text });
    }
  }
  return out;
});

await browser.close();
server.close();

fs.writeFileSync('E:/GitHub/_ab_check/tutorial-blocks.json', JSON.stringify(blocks, null, 1), 'utf8');

console.log('块数:', blocks.length);
const byKind = {};
for (const b of blocks) byKind[b.kind] = (byKind[b.kind] || 0) + 1;
console.log('按类型:', JSON.stringify(byKind));

// 生成 Markdown
const md = [];
for (const b of blocks) {
  const t = b.text;
  switch (b.kind) {
    case 'h1':
      md.push('# ' + t);
      break;
    case 'h2':
      md.push('## ' + t);
      break;
    case 'h3':
      md.push('### ' + t);
      break;
    case 'h4':
      md.push('#### ' + t);
      break;
    case 'li':
      md.push(b.level ? '    - ' + t : '- ' + t);
      break;
    case 'summary':
      md.push('▸ ' + t);
      break;
    case 'code':
      md.push('```', t, '```');
      break;
    case 'th':
      md.push('| **' + t + '** |');
      break;
    case 'td':
      md.push('| ' + t + ' |');
      break;
    default:
      md.push(t);
      break;
  }
}

fs.writeFileSync('E:/GitHub/_ab_check/tutorial-body.md', md.join('\n'), 'utf8');
console.log('Markdown 行数:', md.length);
console.log('\n--- 前 50 行 ---');
md.slice(0, 50).forEach((l) => console.log(l));
