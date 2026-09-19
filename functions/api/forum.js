// ==============================================================
// functions/api/forum.js
// GET    /api/forum?path=/xxx.html   读某页评论
// POST   /api/forum  { path, content }  发评论（需登录）
// DELETE /api/forum  { path, id }       删评论（作者本人 / 管理员 / 站长）

// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, safeUpdate
} from '../_lib/github.js';

const FORUM_FILE = 'forums.json';
const MAX_LENGTH = 2000;
const RATE_WINDOW_MS = 30 * 1000;   // 30 秒
const RATE_MAX = 3;                  // 每 30 秒最多 3 条

function extractForumImageUrls(text) {
  var re = /\/forum-images\/[a-zA-Z0-9_\-\.]+\.(?:png|jpe?g|gif|webp)/gi;
  var seen = {};
  var out = [];
  var m;
  while ((m = re.exec(text)) !== null) {
    if (!seen[m[0]]) { seen[m[0]] = 1; out.push(m[0]); }
  }
  return out;
}

function formatDate(d) {
  var pad = function(n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
         ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function genId() {
  return 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

function normalizePath(p) {
  return String(p || '').trim().replace(/^\//, '');
}

function isValidPath(p) {
  return /^[a-zA-Z0-9_\-\.]+\.html?$/.test(p);
}

// ---------- GET ----------
export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = normalizePath(url.searchParams.get('path') || '');
  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);

  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, FORUM_FILE);
    var data = {};
    if (raw) {
      try { data = JSON.parse(raw) || {}; } catch (e) { data = {}; }
    }
    var key = '/' + path;
    var comments = (data && typeof data === 'object' && Array.isArray(data[key]))
      ? data[key]
      : [];
    return json({ comments: comments });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// ---------- POST ----------
export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const path = normalizePath(body.path || '');
  const content = String(body.content || '').trim();

  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  if (!content) return json({ error: '内容不能为空' }, 400);
  if (content.length > MAX_LENGTH) {
    return json({ error: '内容不能超过 ' + MAX_LENGTH + ' 字符' }, 400);
  }

  // ★ 频率限制：同一用户 30 秒内最多 3 条
  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, FORUM_FILE);
    var data = {};
    if (raw) {
      try { data = JSON.parse(raw) || {}; } catch (e) { data = {}; }
    }
    var key = '/' + path;
    var list = Array.isArray(data[key]) ? data[key] : [];
    // 频率限制为 best-effort：read-check-write 之间存在竞态窗口，
    // 依赖前端按钮 disable + 用户礼貌。攻击者可绕过。
    // 若需硬保证，请改用 D1 + INSERT ... WHERE (SELECT COUNT(*) ...) < N。
    var cutoff = Date.now() - RATE_WINDOW_MS;
    var recentCount = list.filter(function(c) {
      if (!c || c.authorId !== user.id) return false;
      var t = (typeof c.ts === 'number') ? c.ts : Date.parse((c.date || '').replace(' ', 'T'));
      return !isNaN(t) && t > cutoff;
    }).length;
    if (recentCount >= RATE_MAX) {
      return json({ error: '发言过快，请稍后再试' }, 429);
    }
  } catch (e) {
    // 读取失败不阻塞发言
  }

  var comment = {
    id: genId(),
    authorId: user.id,
    author: user.username,
    content: content,
    date: formatDate(new Date()),
    ts: Date.now()   // 精确时间戳，rate limit 用（date 只到分钟，不够）
  };

  try {
    const token = await getInstallationToken(env);
    var key2 = '/' + path;
    await safeUpdate(
      token,
      FORUM_FILE,
      function(data) {
        if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
        if (!Array.isArray(data[key2])) data[key2] = [];
        data[key2].push(comment);
        return JSON.stringify(data, null, 2) + '\n';
      },
      'Add comment to ' + key2 + ' (by ' + user.username + ')'
    );
    return json({ success: true, comment: comment });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// ---------- DELETE ----------
export async function onRequestDelete(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const path = normalizePath(body.path || '');
  const id = String(body.id || '').trim();

  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  if (!id) return json({ error: '缺少评论 ID' }, 400);

  // 判断当前用户是否为管理员/站长
  var isModerator = false;
  try {
    const caller = await env.DB.prepare(
      'SELECT is_owner, is_admin FROM users WHERE id = ?'
    ).bind(user.id).first();
    isModerator = !!(caller && (caller.is_owner || caller.is_admin));
  } catch (e) {}

  var key = '/' + path;

  try {
    const token = await getInstallationToken(env);
    var deleted = null;
    var forbidden = false;

    await safeUpdate(
      token,
      FORUM_FILE,
      function(data) {
        if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
        if (!Array.isArray(data[key])) return null;
        var idx = -1;
        for (var i = 0; i < data[key].length; i++) {
          if (data[key][i] && data[key][i].id === id) { idx = i; break; }
        }
        if (idx === -1) return null;
        var c = data[key][idx];
        if (!isModerator && c.authorId !== user.id) {
          forbidden = true;
          return null;   // 不写入
        }
        deleted = c;
        data[key].splice(idx, 1);
        if (data[key].length === 0) delete data[key];
        return JSON.stringify(data, null, 2) + '\n';
      },
      'Delete comment ' + id + ' from ' + key + ' (by ' + user.username + ')'
    );

    if (forbidden) return json({ error: '只有评论作者、管理员或站长可以删除' }, 403);
    if (!deleted) return json({ error: '评论不存在' }, 404);
    return json({ success: true });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}