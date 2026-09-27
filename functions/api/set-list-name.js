// POST /api/set-list-name  { list, path, name }
// 给总览页面的条目起名/改名（如 regions.html 里 "Region =) -1 - XXX" 的 XXX）

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, safeUpdate
} from '../_lib/github.js';
import { getPage } from '../_lib/pages.js';

const NAMES_FILE = 'list-names.json';

// 允许的总览列表白名单。以后加生物、事件等，在这里加一行即可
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

  if (!ALLOWED_LISTS[list]) {
    return json({ error: '未知的列表：' + list }, 400);
  }

  // 去掉可能的 .html 后缀再统一补
  rawPath = rawPath.replace(/\.html?$/i, '');
  if (!rawPath || !/^[a-zA-Z0-9_\-\.]+$/.test(rawPath)) {
    return json({ error: '文件名格式不正确' }, 400);
  }
  const fullPath = '/' + rawPath + '.html';
  const barePath = rawPath + '.html';

  // name 为空 → 删除该条记录（恢复 [No Data]）；非空 → 新建/覆盖
  if (name.length > MAX_NAME_LENGTH) {
    return json({ error: '名称不能超过 ' + MAX_NAME_LENGTH + ' 个字符' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 确保页面在 D1 里存在（沙盒站草稿不算）
    const record = await getPage(env, barePath);
    if (!record) {
      return json({ error: '页面 /' + barePath + ' 尚未创建，请先在沙盒站发布该页面' }, 404);
    }

    await safeUpdate(
      token,
      NAMES_FILE,
      function(arr) {
        if (!Array.isArray(arr)) arr = [];

        if (!name) {
          const filtered = arr.filter(function(item) {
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