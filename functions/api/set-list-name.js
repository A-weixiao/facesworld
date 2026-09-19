// ==============================================================
// functions/api/set-list-name.js
// POST /api/set-list-name   body: { list, path, name }
// 给总览页面的条目起名/改名
// （如 regions.html 里 "Region =) -1 - XXX" 的 XXX）
// 只允许登录用户调用
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, safeUpdate
} from '../_lib/github.js';

const PAGES_FILE = 'pages.json';
const NAMES_FILE = 'list-names.json';

// ★ 允许的总览列表（白名单）
//   以后加生物、事件等，在这里加一行即可
const ALLOWED_LISTS = {
  regions: 1,
  entities: 1,
  objects: 1,
  events: 1
};

const MAX_NAME_LENGTH = 100;

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const list = String(body.list || '').trim().toLowerCase();
  let rawPath = String(body.path || '').trim().replace(/^\//, '');
  const name = String(body.name || '').trim();

  // ---- 校验 list ----
  if (!ALLOWED_LISTS[list]) {
    return json({ error: '未知的列表：' + list }, 400);
  }

  // ---- 校验 path ----
  // 去掉可能的 .html 后缀再统一补
  rawPath = rawPath.replace(/\.html?$/i, '');
  if (!rawPath || !/^[a-zA-Z0-9_\-%:\.]+$/i.test(rawPath)) {
    return json({ error: '文件名格式不正确' }, 400);
  }
  const fullPath = '/' + rawPath + '.html';
  const barePath = rawPath + '.html';

  // ---- 校验 name ----
  // name 为空 → 删除该条记录（恢复 [No Data]）
  // name 非空 → 新建/覆盖
  if (name.length > MAX_NAME_LENGTH) {
    return json({ error: '名称不能超过 ' + MAX_NAME_LENGTH + ' 个字符' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // ★ 确保页面确实存在（在 pages.json 里，沙盒站草稿不算）
    const pagesRaw = await getFileRaw(token, PAGES_FILE);
    if (!pagesRaw) return json({ error: 'pages.json 不存在' }, 500);

    let pages;
    try { pages = JSON.parse(pagesRaw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 格式错误' }, 500);

    var exists = false;
    for (var i = 0; i < pages.length; i++) {
      var p = String(pages[i].path || '').replace(/^\//, '');
      if (p === barePath) { exists = true; break; }
    }
    if (!exists) {
      return json({ error: '页面 /' + barePath + ' 尚未创建，请先在沙盒站发布该页面' }, 404);
    }

    // ★ 写入 list-names.json
    await safeUpdate(
      token,
      NAMES_FILE,
      function(arr) {
        if (!Array.isArray(arr)) arr = [];

        // 空 name → 删除该条（如果本来就不存在，返回 null 跳过写）
        if (!name) {
          var filtered = arr.filter(function(item) {
            return !(item && item.list === list && item.path === fullPath);
          });
          if (filtered.length === arr.length) return null;
          return formatJsonArray(filtered);
        }

        // 非空 → 更新或新建
        var found = null;
        for (var j = 0; j < arr.length; j++) {
          if (arr[j].list === list && arr[j].path === fullPath) {
            found = arr[j];
            break;
          }
        }
        if (found) {
          if (found.name === name) return null;   // 名字没变，跳过写
          found.name = name;
        } else {
          arr.push({ list: list, path: fullPath, name: name });
        }
        return formatJsonArray(arr);
      },
      'Set list name: ' + list + ' ' + fullPath + ' = ' + name
    );

    return json({ success: true, list: list, path: fullPath, name: name });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}