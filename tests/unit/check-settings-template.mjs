// 用户页设置面板：模板结构检查
//
// 不跑整页渲染（那需要完整 D1 与 GitHub 桩，成本远大于收益），
// 直接检查模板字符串与前端绑定代码是否对得上。
//
// 这类"模板里没有某个 id、JS 却在找它"的错位，正是最容易被漏掉的。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log((cond ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

const tpl = fs.readFileSync(path.join(__dirname, '../../functions/users/[uid].js'), 'utf8');

// 用户页面的交互代码已按面板拆分到 js/user-page/ 下（入口 js/user-page.js
// 只剩调度）。这个测试关心的是「模板里的 id 有没有对应的 JS 绑定」，
// 所以拼整个目录的内容来查，而不是只看某个文件。
function readUserPageJs() {
  const parts = [];
  const root = path.join(__dirname, '../../js/user-page.js');
  if (fs.existsSync(root)) parts.push(fs.readFileSync(root, 'utf8'));
  const dir = path.join(__dirname, '../../js/user-page');
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.js')) parts.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(dir);
  return parts.join('\n');
}

const js = readUserPageJs();

// ---- 1. 模板里有那个 select ----
check('模板含 usStylePlugin', tpl.includes('id="usStylePlugin"'));
check('模板带 data-searchable', /id="usStylePlugin"[^>]*data-searchable/.test(tpl));
check('模板有「样式」标签', /settings-row-label[\s\S]{0,200}样式/.test(tpl));
check('模板有说明文字', /已启用的 CSS 插件/.test(tpl));
check('模板有默认项', /id="usStylePlugin"[\s\S]{0,200}<option value="">/.test(tpl));

// ---- 2. JS 里绑定的是同一个 id ----
check('user-page 绑定 usStylePlugin', /el\('usStylePlugin'\)/.test(js));

// ---- 3. JS 调用的接口存在 ----
const enabledCss = fs.existsSync(path.join(__dirname, '../../functions/api/downloads/enabled-css.js'));
check('enabled-css 端点存在', enabledCss);

const upd = fs.readFileSync(path.join(__dirname, '../../functions/api/account/update-preferences.js'), 'utf8');
check('update-preferences 接收 stylePluginId', /body\.stylePluginId/.test(upd));
check('update-preferences 校验插件归属', /user_plugins/.test(upd) && /该插件未启用/.test(upd));

// ---- 4. bootstrap 下发字段 ----
const boot = fs.readFileSync(path.join(__dirname, '../../functions/api/account/bootstrap.js'), 'utf8');
check('bootstrap 查询 style_plugin_id', /style_plugin_id/.test(boot));
check('bootstrap 返回 stylePluginId', /stylePluginId:/.test(boot));
check(
  'bootstrap 对缺列有降级',
  /含 style_plugin_id 的查询失败，退回基础查询/.test(boot),
);

// ---- 5. account.js 透传 ----
const acc = fs.readFileSync(path.join(__dirname, '../../js/account.js'), 'utf8');
check('account.js 设置 fw.stylePluginId', /fw\.stylePluginId\s*=/.test(acc));

// ---- 6. plugins.js 读取 ----
const pl = fs.readFileSync(path.join(__dirname, '../../js/plugins.js'), 'utf8');
check('plugins.js 读取 fw.stylePluginId', /fw\.stylePluginId/.test(pl));
check('plugins.js 标记 data-style-active', /data-style-active/.test(pl));

// ---- 7. download-info.js 的 Toast ----
const di = fs.readFileSync(path.join(__dirname, '../../js/download-info.js'), 'utf8');

// 只留代码行，去掉注释 —— 注释里会提到原实现的 location.reload()，
// 那是说明文字，不是还在执行的代码。
const diCode = di
  .split(/\r?\n/)
  .filter((l) => !/^\s*\/\//.test(l))
  .join('\n');

check(
  '插件启用分支不再 reload',
  !/downloads\/enable[\s\S]{0,2000}location\.reload\(\)/.test(diCode),
);
check('download-info 弹「已启用插件」', /已启用插件/.test(diCode));
check('download-info 有「立即应用」', /立即应用/.test(diCode));
check('download-info 有 applyPluginStyle', /function applyPluginStyle/.test(diCode));

// ---- 8. Toast 组件与样式 ----
const core = fs.readFileSync(path.join(__dirname, '../../js/core.js'), 'utf8');
check('core.js 提供 fw.ui.toast', /toast:\s*function/.test(core));

const css = fs.readFileSync(path.join(__dirname, '../../css/common.css'), 'utf8');
check('CSS 有 .fw-toast', /\.fw-toast\s*\{/.test(css));
check('CSS 给动作链接下划线', /\.fw-toast-action[\s\S]{0,300}text-decoration:\s*underline/.test(css));
check('CSS 有 .fw-select-search', /\.fw-select-search/.test(css));
check('CSS 有空态样式', /\.fw-select-empty/.test(css));
check('CSS 有 settings-row-hint', /\.settings-row-hint/.test(css));

// ---- 9. 可搜索下拉实现 ----
check('fwSelect 支持 data-searchable', /hasAttribute\('data-searchable'\)/.test(core));
check('实现了过滤逻辑', /function applyFilter/.test(core));
check('支持键盘上下选择', /ArrowDown/.test(core) && /ArrowUp/.test(core));

console.log('\n' + (failures === 0 ? '全部通过' : '失败 ' + failures + ' 项'));
process.exitCode = failures === 0 ? 0 : 1;
