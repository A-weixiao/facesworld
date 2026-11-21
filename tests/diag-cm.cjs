// 诊断 CodeMirror 渲染问题：注入一段脚本，输出各层元素的实际尺寸
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'https://facesworld.gn0.cc';
const DRAFT = process.env.DRAFT || '/drafts/entity-1';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();

  page.on('console', (m) => {
    const t = m.text();
    if (t.startsWith('DIAG')) console.log('  ' + t);
  });

  await page.goto(BASE + DRAFT, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  const hasBtn = await page.locator('#paSourceEdit').count();
  if (hasBtn === 0) {
    console.log('没有编辑按钮（未登录？）');
    await browser.close();
    return;
  }

  await page.click('#paSourceEdit');
  await page.waitForTimeout(3000);

  const diag = await page.evaluate(() => {
    const out = [];

    function info(label, el) {
      if (!el) {
        out.push(label + ': (不存在)');
        return;
      }
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      out.push(
        label +
          ': ' +
          Math.round(r.width) +
          '×' +
          Math.round(r.height) +
          ' display=' +
          cs.display +
          ' h=' +
          cs.height +
          ' ov=' +
          cs.overflow +
          ' vis=' +
          cs.visibility +
          ' op=' +
          cs.opacity +
          ' color=' +
          cs.color +
          ' fs=' +
          cs.fontSize,
      );
    }

    info('panel', document.getElementById('paSourceEditPanel'));
    info('body', document.querySelector('.page-source-edit-body'));
    info('editorBox', document.getElementById('paSourceEditEditorBox'));

    const cmEl = document.querySelector('.page-source-edit-editor .CodeMirror');
    info('CodeMirror', cmEl);
    info('cm-scroll', cmEl && cmEl.querySelector('.CodeMirror-scroll'));
    info('cm-sizer', cmEl && cmEl.querySelector('.CodeMirror-sizer'));

    const lines = cmEl ? cmEl.querySelectorAll('.CodeMirror-line') : [];
    out.push('CodeMirror-line 数量: ' + lines.length);
    if (lines.length > 0) {
      info('第一条 line', lines[0]);
      const span = lines[0].querySelector('span');
      info('  第一个 span', span);
      out.push('  第一行文本: ' + JSON.stringify(lines[0].textContent.slice(0, 60)));
    }

    // CodeMirror 实例状态
    const wrap = cmEl && cmEl.CodeMirror;
    if (wrap) {
      out.push(
        'CM 实例: value长度=' +
          wrap.getValue().length +
          ' 行数=' +
          wrap.lineCount() +
          ' display=' +
          wrap.getWrapperElement().style.display,
      );
    } else {
      out.push('CM 实例: 未挂载到 .CodeMirror 元素上');
    }

    return out;
  });

  console.log('\n=== 尺寸诊断 ===');
  diag.forEach((d) => console.log('  ' + d));

  await browser.close();
})().catch((e) => {
  console.error('异常:', e.message);
  process.exit(1);
});
