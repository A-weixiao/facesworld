// 实地渲染沙盒站，抓取"UI 长什么样、有哪些字"的一手证据
//
// 输出：
//   _ab_check/sandbox-ui/*.png    截图
//   _ab_check/sandbox-ui/*.json   DOM 结构与可见文案
//
// 用法：node _ab_check/sandbox-audit.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SITE = path.resolve('E:/GitHub/facesworld');
const OUT = 'E:/GitHub/_ab_check/sandbox-ui';
fs.mkdirSync(OUT, { recursive: true });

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
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(req.url.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/sandbox/index.html';
  // 已经带扩展名就原样用，否则补 .html（与 Pages 的去后缀行为一致）
  if (!/\.[a-z0-9]+$/i.test(rel)) rel += '.html';
  const f = path.join(SITE, rel);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!DOCTYPE html><html><body>404 ' + rel + '</body></html>');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const BASE = 'http://127.0.0.1:' + port;

// 模拟已登录 / 未登录两种状态
const LOGGED_IN = {
  user: {
    id: 1,
    username: 'A_weixiao',
    is_owner: true,
    is_admin: true,
    avatar_url: null,
    tab_size: 2,
  },
  emailPenaltyStage: 0,
};

const DRAFTS = [
  {
    path: 'drafts/entity-1.html',
    title: '实体 -1',
    author: 'A_weixiao',
    authorId: 1,
    date: '2026-11-20 14:30',
    status: 'draft',
    tags: ['生物'],
    targetSite: 'main',
    theme: '',
  },
  {
    path: 'drafts/equal-circle.html',
    title: '等号圆圈',
    author: 'A_weixiao',
    authorId: 1,
    date: '2026-11-19 09:12',
    status: 'pending',
    tags: ['区域'],
    targetSite: 'main',
    theme: '',
  },
  {
    path: 'drafts/tags-guide.html',
    title: '标签指南',
    author: 'A_weixiao',
    authorId: 1,
    date: '2026-11-18 21:05',
    status: 'draft',
    tags: ['功能'],
    targetSite: 'main',
    theme: '',
  },
];

const THEMES = {
  themes: [
    {
      id: 'faces-world',
      path: '/theme_faces-world.html',
      displayTitle: "Face's World板式",
      subtitle: '默认',
      category: '默认板式',
    },
    {
      id: 'moonlight',
      path: '/theme_moonlight.html',
      displayTitle: '海上生明月',
      subtitle: '暗色',
      category: '默认板式',
    },
  ],
};

async function stubApi(page, { loggedIn }) {
  await page.route('**/api/**', (route) => {
    const u = new URL(route.request().url());
    const p = u.pathname;

    const json = (obj) => route.fulfill({ json: obj });

    if (p === '/api/account/bootstrap') {
      return json(loggedIn ? LOGGED_IN : { user: null, emailPenaltyStage: 0 });
    }
    if (p === '/api/meta/roles') {
      return json({
        roles: {
          activeUserIds: [1],
          activeUsernames: ['A_weixiao'],
          usernamesById: { 1: 'A_weixiao' },
          idsByUsername: { A_weixiao: 1 },
          avatars: {},
          owners: ['A_weixiao'],
          admins: [],
          formerOwners: [],
          avatarsById: {},
          ownersById: [1],
          adminsById: [],
          formerOwnersById: [],
        },
      });
    }
    if (p === '/api/meta/sandbox-stats') {
      // 真实形状：{ my: { drafts: {total,revision,pending,ready}, published }, recent: [...] }
      return json({
        my: {
          drafts: { total: 3, revision: 2, pending: 1, ready: 0 },
          published: 5,
        },
        recent: [
          {
            path: 'drafts/entity-1.html',
            title: '实体 -1',
            author: 'A_weixiao',
            authorId: 1,
            date: '2026-11-20 14:30',
            status: 'revision',
          },
          {
            path: 'drafts/equal-circle.html',
            title: '等号圆圈',
            author: 'A_weixiao',
            authorId: 1,
            date: '2026-11-19 09:12',
            status: 'pending',
          },
          {
            path: 'drafts/tags-guide.html',
            title: '标签指南',
            author: 'A_weixiao',
            authorId: 1,
            date: '2026-11-18 21:05',
            status: 'ready',
          },
        ],
      });
    }
    if (p === '/api/draft' || p === '/api/draft/') return json(DRAFTS);
    if (p === '/api/meta/themes') return json(THEMES);
    if (p === '/api/page/local--files') {
      // 用**仓库里真实存在**的图片，否则本地服务 404，页面会退化成文件名条
      return json({
        files: [
          {
            name: '地球.webp',
            url: '/local--files/地球.webp',
            size: 3390928,
            uploaderId: 1,
            uploaderName: 'A_weixiao',
          },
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
        ],
      });
    }
    if (p === '/api/account/settings') return json({});
    return json({});
  });
}

const browser = await chromium.launch({
  channel: 'msedge',
  // 关键：layout.js 按 location.hostname 判断当前是哪个子站。
  // 用 127.0.0.1 打开会被当成主站，抓到的是主站的头和侧栏。
  // 这里把 *.facesworld.test 整体映射回本地，才能看到真实的沙盒站外观。
  //
  // 注意 host-resolver-rules 只能传一条（后一条会覆盖前一条），
  // 所以用正则一次性覆盖所有子域。
  args: ['--host-resolver-rules=MAP *.facesworld.test 127.0.0.1'],
});

/** 本地端口 + 子站域名，让前端的 hostname 判定生效 */
const SB = (p) => 'http://sandbox.facesworld.test:' + port + p;
const MAIN = (p) => 'http://main.facesworld.test:' + port + p;
void MAIN;

/** 抓一个页面的结构、文案、可点元素、表单控件 */
async function capture(name, url, opts = {}) {
  const page = await browser.newPage({
    viewport: opts.viewport || { width: 1280, height: 900 },
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));

  await stubApi(page, { loggedIn: opts.loggedIn });
  await page.goto(url, { waitUntil: 'load', timeout: 20000 });
  await page.waitForTimeout(opts.wait || 900);

  const data = await page.evaluate(() => {
    const vis = (el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return (
        cs.display !== 'none' &&
        cs.visibility !== 'hidden' &&
        parseFloat(cs.opacity) > 0 &&
        r.width > 0 &&
        r.height > 0
      );
    };

    // 主体区域（正文）
    const main = document.querySelector('main') || document.body;

    // 所有可见文字节点，按 DOM 顺序
    const texts = [];
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const t = n.nodeValue.replace(/\s+/g, ' ').trim();
      if (!t) continue;
      const parent = n.parentElement;
      if (!parent || !vis(parent)) continue;
      texts.push({
        text: t,
        tag: parent.tagName.toLowerCase(),
        cls: parent.className && typeof parent.className === 'string' ? parent.className : '',
      });
    }

    // 交互元素
    const interactive = [];
    main.querySelectorAll('a,button,input,select,textarea,[role=button]').forEach((el) => {
      if (!vis(el)) return;
      const r = el.getBoundingClientRect();
      interactive.push({
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type') || '',
        id: el.id || '',
        cls: el.className && typeof el.className === 'string' ? el.className : '',
        text: (el.innerText || el.value || el.placeholder || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        placeholder: el.getAttribute('placeholder') || '',
        href: el.getAttribute('href') || '',
        disabled: !!el.disabled,
        box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      });
    });

    // 标题层级
    const headings = [];
    main.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((el) => {
      if (!vis(el)) return;
      headings.push({
        level: el.tagName.toLowerCase(),
        text: el.innerText.replace(/\s+/g, ' ').trim(),
      });
    });

    // 侧栏结构
    const sidebar = document.querySelector('.left-sidebar');
    const sidebarGroups = [];
    if (sidebar) {
      sidebar.querySelectorAll('[data-section], .sidebar-section, .section-title').forEach((el) => {
        const t = (el.querySelector('.section-title') || el).innerText.replace(/\s+/g, ' ').trim();
        if (t) sidebarGroups.push(t);
      });
    }
    const sidebarLinks = [];
    if (sidebar) {
      sidebar.querySelectorAll('a').forEach((a) => {
        const t = (a.innerText || '').replace(/\s+/g, ' ').trim();
        if (t) sidebarLinks.push({ text: t, href: a.getAttribute('href') || '' });
      });
    }

    const header = document.querySelector('.site-header');
    const footer = document.querySelector('.site-footer');

    return {
      title: document.title,
      url: location.href,
      headerText: header ? header.innerText.replace(/\s+/g, ' ').trim() : null,
      footerText: footer ? footer.innerText.replace(/\s+/g, ' ').trim() : null,
      headings,
      texts,
      interactive,
      sidebarGroups,
      sidebarLinks,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      theme: document.documentElement.getAttribute('data-theme'),
      mainWidth: Math.round(main.getBoundingClientRect().width),
    };
  });

  data.scriptErrors = errors;

  fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify(data, null, 2), 'utf8');
  await page.screenshot({
    path: path.join(OUT, name + '.png'),
    fullPage: opts.fullPage !== false,
  });

  await page.close();
  return data;
}

const results = [];

// ---- 沙盒站主页：未登录 ----
results.push(
  await capture('01-home-logged-out', SB('/sandbox/index.html'), { loggedIn: false }),
);

// ---- 沙盒站主页：已登录 ----
results.push(await capture('02-home-logged-in', SB('/sandbox/index.html'), { loggedIn: true }));

// ---- 草稿搜索页 ----
results.push(
  await capture('03-search', SB('/sandbox/search.html'), { loggedIn: true }),
);

// ---- 站内图片页 ----
results.push(
  await capture('04-local-files', SB('/sandbox/local--files.html'), { loggedIn: true }),
);

// ---- 创作者教程 ----
results.push(
  await capture('05-tutorial', SB('/sandbox/tutorial.html'), {
    loggedIn: true,
    fullPage: true,
  }),
);

// ---- 窄屏：主页 ----
results.push(
  await capture('06-home-mobile', SB('/sandbox/index.html'), {
    loggedIn: true,
    viewport: { width: 390, height: 844 },
  }),
);

// ---- 窄屏：搜索 ----
results.push(
  await capture('07-search-mobile', SB('/sandbox/search.html'), {
    loggedIn: true,
    viewport: { width: 390, height: 844 },
  }),
);

await browser.close();
server.close();

console.log('\n=== 抓取完成 ===');
for (const r of results) {
  console.log(
    `${r.url.padEnd(30)} 标题=${JSON.stringify(r.title)} 文本节点=${r.texts.length} 可交互=${r.interactive.length} 脚本错误=${r.scriptErrors.length}`,
  );
}
