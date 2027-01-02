// POST /api/draft/list-name  { list, path, name }
// 权限：登录用户
// 用途：为总览页条目设置显示名（如 regions.html 中
//       "Region =) -1 - XXX" 的 XXX）
//
// name 为空时删除该条记录，恢复默认的 [No Data] 展示。
//
// 当前 list-page.js 已改为从页面 title 读取显示名，不再依赖
// list-names.json。本接口保留以兼容旧链接与外部调用。

import { requireLogin, formatJsonArray } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';

import { checkRateLimit } from '../../_lib/ratelimit.js';
import { getInstallationToken, safeUpdate } from '../../_lib/github.js';
import { getPage } from '../../_lib/pages.js';

const NAMES_FILE = 'json/list-names.json';

// 允许的列表白名单。新增总览列表时在此追加一行。
const ALLOWED_LISTS = {
  regions: 1,
  entities: 1,
  objects: 1,
  events: 1,
};

const MAX_NAME_LENGTH = 100;

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  // 限流：每次调用都可能改 json/list-names.json 并产生一次 GitHub commit。
  const rl = await checkRateLimit(env, 'draft-listname:' + user.id, 60 * 1000, 20, context);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const list = String(body.list || '')
    .trim()
    .toLowerCase();
  let rawPath = String(body.path || '')
    .trim()
    .replace(/^\//, '');
  const name = String(body.name || '').trim();

  if (!ALLOWED_LISTS[list]) {
    return json({ error: '未知的列表：' + list }, 400);
  }

  // 去掉可能的 .html 后缀后统一补全
  rawPath = rawPath.replace(/\.html?$/i, '');
  if (!rawPath || !/^[a-z0-9_\-]+$/.test(rawPath)) {
    return json({ error: '文件名格式不正确' }, 400);
  }
  const fullPath = '/' + rawPath + '.html';
  const barePath = rawPath + '.html';

  // name 为空时删除记录；非空时新建或覆盖
  if (name.length > MAX_NAME_LENGTH) {
    return json({ error: '名称不能超过 ' + MAX_NAME_LENGTH + ' 个字符' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 确认页面已存在于 D1。沙盒草稿不计入总览。
    const record = await getPage(env, barePath);
    if (!record) {
      return json({ error: '页面 /' + barePath + ' 尚未创建，请先在沙盒站发布该页面' }, 404);
    }

    await safeUpdate(
      token,
      NAMES_FILE,
      function (arr) {
        if (!Array.isArray(arr)) arr = [];

        if (!name) {
          const filtered = arr.filter(function (item) {
            return !(item && item.list === list && item.path === fullPath);
          });
          if (filtered.length === arr.length) return null;
          return formatJsonArray(filtered);
        }

        let found = null;
        for (let j = 0; j < arr.length; j++) {
          if (arr[j].list === list && arr[j].path === fullPath) {
            found = arr[j];
            break;
          }
        }
        if (found) {
          if (found.name === name) return null; // 名称未变，跳过写入
          found.name = name;
        } else {
          arr.push({ list: list, path: fullPath, name: name });
        }
        return formatJsonArray(arr);
      },
      'Set list name: ' + list + ' ' + fullPath + ' = ' + name,
    );

    return json({ success: true, list: list, path: fullPath, name: name });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
