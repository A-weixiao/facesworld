// 触发并捕获「需要操作才出现」的 UI 状态
//
// sandbox-ui.md 只覆盖了静态首屏。这里把需要点击/输入/失败才出现的
// 状态逐个造出来：表单校验报错、类型切换、迭代页锁标签、确认弹窗、
// 成功/失败提示、灯箱、上传弹窗……
//
// 输出：_ab_check/sandbox-ui/st-*.png + st-*.json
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
  if (!/\.[a-z0-9]+$/i.test(rel)) rel += '.html';
  const f = path.join(SITE, rel);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('404');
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

const OWNER = {
  id: 1,
  username: 'A_weixiao',
  is_owner: true,
  is_admin: true,
  avatar_url: null,
  tab_size: 2,
};
const ROLES = {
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
};

const DRAFTS = [
  {
    path: 'drafts/entity-1.html',
    title: '实体 -1',
    author: 'A_weixiao',
    authorId: 1,
    date: '2026-11-20 14:30',
    status: 'revision',
    tags: ['生物'],
  },
  {
    path: 'drafts/equal-circle.html',
    title: '等号圆圈',
    author: 'A_weixiao',
    authorId: 1,
    date: '2026-11-19 09:12',
    status: 'pending',
    tags: ['区域'],
  },
  {
    path: 'drafts/done-one.html',
    title: '已上线的那篇',
    author: 'A_weixiao',
    authorId: 1,
    date: '2026-11-18 21:05',
    status: 'ready',
    tags: ['功能'],
  },
  {
    path: 'drafts/other.html',
    title: '别人的草稿',
    author: 'someone_else',
    authorId: 9,
    date: '2026-11-17 10:00',
    status: 'revision',
    tags: ['区域'],
  },
];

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
];

/** 可编程的接口桩：返回体可按场景改 */
function makeStub(state) {
  return async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const p = u.pathname;
    const json = (o, status = 200) => route.fulfill({ status, json: o });

    if (p === '/api/account/bootstrap') {
      return json(state.loggedIn ? { user: OWNER, emailPenaltyStage: 0 } : { user: null });
    }
    if (p === '/api/meta/roles') return json(ROLES);
    if (p === '/api/meta/sandbox-stats') {
      if (state.statsFail) return json({ error: 'boom' }, 500);
      return json({
        my: { drafts: { total: 3, revision: 1, pending: 1, ready: 1 }, published: 5 },
        recent: DRAFTS.slice(0, 3),
      });
    }
    if (p === '/api/meta/themes') {
      return json({
        themes: [
          { id: 'faces-world', displayTitle: "Face's World板式", path: '/theme-faces-world.html' },
          { id: 'moonlight', displayTitle: '海上生明月', path: '/theme-moonlight.html' },
        ],
      });
    }
    if (p === '/api/draft' && req.method() === 'GET') return json(DRAFTS);
    if (p === '/api/draft' && req.method() === 'POST') {
      if (state.createFail) {
        return json({ error: state.createFailMsg || '文件名已存在' }, state.createFailStatus || 409);
      }
      return json({ success: true, path: 'drafts/new.html' });
    }
    if (p === '/api/page') {
      // 迭代页锁标签：主页面是否存在
      if (state.basePageExists) {
        return json({ page: { path: '/regions.html', title: '区域', tags: ['区域', '世界'] } });
      }
      return json({ error: '页面不存在' }, 404);
    }
    if (p === '/api/review/submit') {
      if (state.reviewFail) return json({ error: '草稿状态不允许提交' }, 409);
      return json({ success: true, path: 'drafts/entity-1.html' });
    }
    if (p === '/api/page/delete') {
      if (state.deleteFail) return json({ error: '只有站长可以删除页面' }, 403);
      return json({ success: true });
    }
    if (p === '/api/page/local--files') return json({ files: IMGS });
    if (p === '/api/page/local--files/meta') return json({ license: 'CC BY-SA 4.0' });
    return json({});
  };
}

/** 抓弹窗 / 提示：把当前可见的 modal / alert 文字取出来 */
async function grabOverlay(page) {
  return page.evaluate(() => {
    const out = [];
    document
      .querySelectorAll(
        '.ui-modal, .ui-modal-overlay, [class*="ui-modal"], .fw-modal, [role="dialog"]',
      )
      .forEach((el) => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        out.push({
          cls: el.className,
          text: el.innerText.replace(/\n{3,}/g, '\n\n').trim(),
          box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
        });
      });
    return out;
  });
}

const results = [];

async function shot(name, page, extra) {
  await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: false });
  const overlay = await grabOverlay(page);
  const data = {
    url: page.url(),
    title: await page.title(),
    overlay,
    ...(extra || {}),
  };
  fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify(data, null, 2), 'utf8');
  results.push({ name, overlay: overlay.length, extra });
  console.log(
    `  [${name}] 弹层=${overlay.length}` +
      (overlay.length ? ' → ' + JSON.stringify(overlay[0].text.slice(0, 60)) : ''),
  );
}

function newPage(state) {
  return (async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', (e) => console.log('    !! 脚本错误:', e.message.slice(0, 120)));
    await page.route('**/api/**', makeStub(state));
    return page;
  })();
}

const base = `http://sandbox.facesworld.test:${port}`;

// ============================================================
// A. 新建表单：校验报错逐个触发
// ============================================================

console.log('\n=== A. 表单校验报错 ===');
{
  const page = await newPage({ loggedIn: true });
  await page.goto(base + '/sandbox/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(700);

  // 每个校验分支：设文件名 → 点创建 → 读错误
  const cases = [
    { name: 'A1-空文件名', file: '', want: '请填写文件名' },
    { name: 'A2-中文文件名', file: '区域.html', want: '文件名不能包含中文' },
    { name: 'A3-大写字母', file: 'Region.html', want: '文件名不能包含大写字母' },
    { name: 'A4-下划线', file: 'my_page.html', want: '下划线' },
    { name: 'A5-后缀错误', file: 'abc.txt', want: '页面文件名格式' },
  ];
  for (const c of cases) {
    await page.fill('#sbFileName', c.file);
    await page.click('#sbSubmit');
    await page.waitForTimeout(250);
    const err = await page.evaluate(() => {
      const e = document.getElementById('sbFileNameError');
      const input = document.getElementById('sbFileName');
      return {
        hidden: e ? e.hidden : null,
        text: e ? e.textContent : null,
        inputHasErrorClass: input ? input.classList.contains('error') : null,
      };
    });
    console.log(`  ${c.name}: ${JSON.stringify(err.text)}`);
    if (c.name === 'A2-中文文件名') await shot('st-A2-中文文件名报错', page, { err });
  }
  await page.close();
}

// ============================================================
// B. 类型切到「板式」：字段组整体替换
// ============================================================

console.log('\n=== B. 板式表单 ===');
{
  const page = await newPage({ loggedIn: true });
  await page.goto(base + '/sandbox/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(700);

  await page.check('input[name="sbType"][value="theme"]');
  await page.waitForTimeout(300);

  const fields = await page.evaluate(() => {
    const vis = (el) => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== 'none' && r.width > 0 && r.height > 0;
    };
    const labels = [...document.querySelectorAll('#sbForm label')].filter(vis).map((l) => l.innerText.trim());
    const hints = [...document.querySelectorAll('#sbForm .sb-field-hint')].filter(vis).map((h) => h.innerText.trim());
    return {
      pageFieldsHidden: document.getElementById('sbPageFields').hidden,
      themeFieldsHidden: document.getElementById('sbThemeFields').hidden,
      labels,
      hints,
    };
  });
  console.log('  可见标签:', JSON.stringify(fields.labels));
  console.log('  可见提示:', JSON.stringify(fields.hints));
  await shot('st-B1-板式表单', page, fields);

  // 板式校验：空图片
  await page.fill('#sbFileName', 'mytheme.css');
  await page.click('#sbSubmit');
  await page.waitForTimeout(250);
  const err = await page.evaluate(() => {
    const e = document.getElementById('sbFileNameError');
    return { text: e.textContent, hidden: e.hidden };
  });
  console.log('  板式空图片报错:', JSON.stringify(err.text));
  await shot('st-B2-板式缺图片报错', page, { err });

  await page.close();
}

// ============================================================
// C. 迭代页 -partN：标签锁定（两种情形）
// ============================================================

console.log('\n=== C. 迭代页标签锁定 ===');
{
  // C1 主页面存在 → 继承标签
  const page = await newPage({ loggedIn: true, basePageExists: true });
  await page.goto(base + '/sandbox/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(700);
  await page.fill('#sbFileName', 'regions-part2.html');
  await page.waitForTimeout(600);
  const locked = await page.evaluate(() => {
    const t = document.getElementById('sbTags');
    const hint = document.getElementById('sbTagsHint');
    return {
      readOnly: t.readOnly,
      value: t.value,
      hasLockedClass: t.classList.contains('sb-locked'),
      hintText: hint ? hint.textContent : null,
      hintHidden: hint ? hint.hidden : null,
    };
  });
  console.log('  主页面存在:', JSON.stringify(locked));
  await shot('st-C1-迭代页继承标签', page, locked);
  await page.close();

  // C2 主页面不存在 → 拦截
  const page2 = await newPage({ loggedIn: true, basePageExists: false });
  await page2.goto(base + '/sandbox/index.html', { waitUntil: 'load' });
  await page2.waitForTimeout(700);
  await page2.fill('#sbFileName', 'ghost-part3.html');
  await page2.waitForTimeout(600);
  const missing = await page2.evaluate(() => {
    const t = document.getElementById('sbTags');
    const hint = document.getElementById('sbTagsHint');
    return { readOnly: t.readOnly, value: t.value, hintText: hint ? hint.textContent : null };
  });
  console.log('  主页面不存在:', JSON.stringify(missing));
  await shot('st-C2-迭代页缺主页面', page2, missing);
  await page2.close();
}

// ============================================================
// D. 创建成功 / 创建失败
// ============================================================

console.log('\n=== D. 创建结果 ===');
{
  const page = await newPage({ loggedIn: true });
  await page.goto(base + '/sandbox/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(700);
  await page.fill('#sbFileName', 'new-page.html');
  await page.fill('#sbTitle', '新页面');
  await page.click('#sbSubmit');
  await page.waitForTimeout(700);
  const ok = await page.evaluate(() => {
    const r = document.getElementById('sbResult');
    return { hidden: r.hidden, cls: r.className, text: r.textContent };
  });
  console.log('  成功:', JSON.stringify(ok.text));
  await shot('st-D1-创建成功', page, ok);
  await page.close();

  const page2 = await newPage({ loggedIn: true, createFail: true, createFailStatus: 409 });
  await page2.goto(base + '/sandbox/index.html', { waitUntil: 'load' });
  await page2.waitForTimeout(700);
  await page2.fill('#sbFileName', 'dup.html');
  await page2.click('#sbSubmit');
  await page2.waitForTimeout(700);
  const bad = await page2.evaluate(() => {
    const r = document.getElementById('sbResult');
    return { hidden: r.hidden, cls: r.className, text: r.textContent };
  });
  console.log('  失败:', JSON.stringify(bad.text));
  await shot('st-D2-创建失败', page2, bad);
  await page2.close();

  // 提交中（拦截 POST 让它挂住）
  const page3 = await newPage({ loggedIn: true });
  await page3.route('**/api/draft', async (route) => {
    if (route.request().method() === 'POST') {
      await new Promise((r) => setTimeout(r, 4000));
      return route.fulfill({ json: { success: true } });
    }
    return route.fulfill({ json: DRAFTS });
  });
  await page3.goto(base + '/sandbox/index.html', { waitUntil: 'load' });
  await page3.waitForTimeout(700);
  await page3.fill('#sbFileName', 'slow.html');
  await page3.click('#sbSubmit');
  await page3.waitForTimeout(500);
  const pending = await page3.evaluate(() => {
    const b = document.getElementById('sbSubmit');
    return { text: b.textContent, disabled: b.disabled };
  });
  console.log('  提交中:', JSON.stringify(pending));
  await shot('st-D3-提交中', page3, pending);
  await page3.close();
}

// ============================================================
// E. 草稿列表：确认弹窗、成功提示、已上线标记
// ============================================================

console.log('\n=== E. 草稿列表交互 ===');
{
  const page = await newPage({ loggedIn: true });
  await page.goto(base + '/sandbox/search.html', { waitUntil: 'load' });
  await page.waitForTimeout(900);

  // 四种卡片状态
  const cards = await page.evaluate(() =>
    [...document.querySelectorAll('.sb-card')].map((c) => ({
      title: c.querySelector('.sb-title')?.innerText,
      status: c.querySelector('.sb-badge')?.innerText,
      hasPublish: !!c.querySelector('.sb-publish-btn'),
      hasDelete: !!c.querySelector('.sb-delete-btn'),
      publishedTag: c.querySelector('.sb-published-tag')?.innerText || null,
    })),
  );
  console.log('  卡片状态:', JSON.stringify(cards, null, 1));
  await shot('st-E1-草稿列表四态', page, { cards });

  // 点「提交审核」→ 确认弹窗
  const pubBtn = await page.$('.sb-publish-btn');
  if (pubBtn) {
    await pubBtn.click();
    await page.waitForTimeout(600);
    await shot('st-E2-提交审核确认框', page);
    // 取消
    const cancel = await page.$('.ui-modal-btn:not(.primary), .ui-modal-cancel');
    if (cancel) {
      await cancel.click();
      await page.waitForTimeout(300);
    }
  }

  // 点「删除」→ 危险确认框
  const delBtn = await page.$('.sb-delete-btn');
  if (delBtn) {
    await delBtn.click();
    await page.waitForTimeout(600);
    await shot('st-E3-删除确认框', page);
    const cancel2 = await page.$('.ui-modal-btn:not(.primary), .ui-modal-cancel');
    if (cancel2) {
      await cancel2.click();
      await page.waitForTimeout(300);
    }
  }

  // 确认提交 → 成功提示
  const pub2 = await page.$('.sb-publish-btn');
  if (pub2) {
    await pub2.click();
    await page.waitForTimeout(500);
    const okBtn = await page.$('.ui-modal-btn.primary, .ui-modal-ok');
    if (okBtn) {
      await okBtn.click();
      await page.waitForTimeout(900);
      await shot('st-E4-提交审核成功', page);
    }
  }

  // 搜索无匹配
  await page.fill('#sbSearch', 'zzzzz');
  await page.waitForTimeout(500);
  const empty = await page.evaluate(() => ({
    stats: document.getElementById('sbStats')?.textContent,
    empty: document.querySelector('.sb-empty')?.textContent,
  }));
  console.log('  搜索无匹配:', JSON.stringify(empty));
  await shot('st-E5-搜索无匹配', page, empty);

  await page.close();
}

// ============================================================
// F. 站内图片：灯箱、上传弹窗、只看我的
// ============================================================

console.log('\n=== F. 站内图片交互 ===');
{
  const page = await newPage({ loggedIn: true });
  await page.goto(base + '/sandbox/local--files.html', { waitUntil: 'load' });
  await page.waitForTimeout(1200);

  // 点第一张卡 → 灯箱
  //
  // ⚠️ 这里其实有**两盏灯箱**叠着：
  //   · `.lf-lightbox`  —— local--files.html 自带的，有 ✕ 按钮，支持 Esc
  //   · `.fw-lightbox`  —— js/content.js 的全局图片灯箱，只能点任意处关闭
  // 点卡片会同时触发两者（卡片里的 img 命中了 content.js 的全局监听），
  // 所以先用 ✕ 关页面灯箱，再点空白处关全局灯箱。
  const card = await page.$('.lf-card');
  if (card) {
    await card.click();
    await page.waitForTimeout(700);
    const bothOpen = await page.evaluate(() => ({
      lf: document.getElementById('lfLightbox')?.className,
      fw: document.querySelector('.fw-lightbox')
        ? getComputedStyle(document.querySelector('.fw-lightbox')).display
        : 'none',
    }));
    console.log('  两个灯箱状态:', JSON.stringify(bothOpen));
    await shot('st-F1-图片灯箱', page, { bothOpen });

    // 关掉两盏灯箱。
    //
    // 不用点 ✕ 也不用 Esc：两盏灯箱的 z-index 互相盖，Playwright 的
    // 可点性检查会一直等到超时。这里直接改 display / classList，
    // 对"抓下一张截图"这个目的完全等价（不影响要记录的 UI 事实）。
    await page.evaluate(() => {
      const lf = document.getElementById('lfLightbox');
      if (lf) lf.classList.remove('open');
      const fw = document.querySelector('.fw-lightbox');
      if (fw) fw.style.display = 'none';
    });
    await page.waitForTimeout(400);

    const closed = await page.evaluate(() => ({
      lfOpen: document.getElementById('lfLightbox')?.classList.contains('open'),
      fwDisplay: document.querySelector('.fw-lightbox')
        ? getComputedStyle(document.querySelector('.fw-lightbox')).display
        : 'none',
    }));
    console.log('  关闭后:', JSON.stringify(closed));
  }

  // 点「+ 上传」→ 它只是触发隐藏的 file input，选完文件才弹授权信息窗
  //
  // 所以这里用 setInputFiles 走完真实链路：选一张图 → 弹窗出现。
  const upBtn = await page.$('#lfUploadBtn');
  if (upBtn && (await upBtn.isVisible())) {
    // 先记录"只点按钮"会发生什么（不会弹窗）
    await upBtn.click();
    await page.waitForTimeout(400);
    const afterClick = await page.evaluate(() => {
      const m = document.getElementById('lfLicenseModal');
      return { modalDisplay: m ? getComputedStyle(m).display : 'no-modal' };
    });
    console.log('  只点「+ 上传」:', JSON.stringify(afterClick));

    // 再造一个真实图片文件塞进 input
    const fileInput = await page.$('#lfUploadFile, input[type="file"]');
    if (fileInput) {
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      const tmpFile = path.join(OUT, '_probe.png');
      fs.writeFileSync(tmpFile, png);
      await fileInput.setInputFiles(tmpFile);
      await page.waitForTimeout(900);

      const modalInfo = await page.evaluate(() => {
        const m = document.getElementById('lfLicenseModal');
        if (!m) return null;
        const r = m.getBoundingClientRect();
        return {
          display: getComputedStyle(m).display,
          visible: r.width > 0 && r.height > 0,
          text: m.innerText.replace(/\n{3,}/g, '\n\n').trim(),
        };
      });
      console.log('  选文件后:', JSON.stringify(modalInfo?.display));
      await shot('st-F2-上传授权弹窗', page, { modalInfo });

      await page.evaluate(() => {
        const m = document.getElementById('lfLicenseModal');
        if (m) m.style.display = 'none';
      });
      await page.waitForTimeout(200);
      fs.unlinkSync(tmpFile);
    }
  } else {
    console.log('  上传按钮不可见，跳过');
  }

  // 点「只看我的」
  const mineBtn = await page.$('#lfFilterMine');
  if (mineBtn && (await mineBtn.isVisible())) {
    await mineBtn.click();
    await page.waitForTimeout(700);
    const st = await page.evaluate(() => ({
      text: document.querySelector('.lf-count, #lfCount, .lf-stats')?.textContent || '',
      cards: document.querySelectorAll('.lf-card').length,
      mineActive: document.getElementById('lfFilterMine')?.className,
    }));
    console.log('  只看我的:', JSON.stringify(st));
    await shot('st-F3-只看我的', page, st);
  }

  await page.close();
}

// ============================================================
// G. 未登录：提示与权限
// ============================================================

console.log('\n=== G. 未登录态 ===');
{
  const page = await newPage({ loggedIn: false });
  await page.goto(base + '/sandbox/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(700);

  const hint = await page.evaluate(() => {
    const h = document.getElementById('sbHomeLoginHint');
    const newSec = document.getElementById('sbHomeNewSection');
    const mine = document.getElementById('sbHomeMine');
    return { hintHidden: h?.hidden, hintText: h?.innerText, newHidden: newSec?.hidden, mineHidden: mine?.hidden };
  });
  console.log('  未登录主页:', JSON.stringify(hint));
  await shot('st-G1-未登录主页', page, hint);

  // 点「登录」看弹窗
  const loginBtn = await page.$('#sbHomeLoginBtn');
  if (loginBtn) {
    await loginBtn.click();
    await page.waitForTimeout(800);
    await shot('st-G2-登录弹窗', page);
  }
  await page.close();
}

// ============================================================
// H. 统计接口失败
// ============================================================

console.log('\n=== H. 统计接口失败 ===');
{
  const page = await newPage({ loggedIn: true, statsFail: true });
  await page.goto(base + '/sandbox/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const st = await page.evaluate(() => ({
    stats: document.getElementById('sbHomeStats')?.innerText,
    recent: document.getElementById('sbHomeRecent')?.innerText,
    recentHidden: document.getElementById('sbHomeRecentSection')?.hidden,
  }));
  console.log('  统计失败:', JSON.stringify(st));
  await shot('st-H1-统计接口失败', page, st);
  await page.close();
}

await browser.close();
server.close();

fs.writeFileSync(path.join(OUT, 'states-index.json'), JSON.stringify(results, null, 2), 'utf8');
console.log('\n=== 完成，共 ' + results.length + ' 个状态 ===');
