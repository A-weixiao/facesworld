// ==============================================================
// functions/api/add-coauthor.js
// POST /api/add-coauthor
// body: { path, username? , userId?, label? }
//   · username / userId 二选一
//   · label 可选，2-5 字，留空默认「共同创作者」
// 只有页面原作者可以调用
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { getPage, upsertPage, scheduleMirror } from '../_lib/pages.js';

const DEFAULT_LABEL = '共同创作者';
const MIN_LABEL = 2;
const MAX_LABEL = 5;

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const pagePath   = (body.path || '').trim().replace(/^\//, '');
  const coUsername = (body.username || '').trim();
  const coUserId   = body.userId;
  const rawLabel   = (body.label || '').trim();
  const label      = rawLabel || DEFAULT_LABEL;

  if (!pagePath) return json({ error: '参数不完整' }, 400);
  if (!coUsername && coUserId == null) {
    return json({ error: '请提供用户名或用户 ID' }, 400);
  }
  if (!/^[a-zA-Z0-9_\-\.]+\.html?$/.test(pagePath) || pagePath.indexOf('..') !== -1) {
    return json({ error: '路径不合法' }, 400);
  }
  //  用码点数（码点）而不是 UTF-16 码元
  //    emoji 🙂 = 1 码点但 2 码元；扩展 CJK 𠮷 = 1 码点但 2 码元
  var labelLen = Array.from(label).length;
  if (labelLen < MIN_LABEL || labelLen > MAX_LABEL) {
    return json({ error: '标签长度需 ' + MIN_LABEL + '-' + MAX_LABEL + ' 个字' }, 400);
  }

  try {
    // 读 D1
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面' }, 404);

    // 只允许原作者操作
    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }
    if (record.authorId !== user.id) {
      return json({ error: '只有原作者可以添加共同创作者' }, 403);
    }

    // 查目标用户
    var target;
    if (coUserId != null) {
      var uid = Number(coUserId);
      if (!Number.isFinite(uid) || uid <= 0 || uid !== Math.floor(uid)) {
        return json({ error: '用户 ID 格式不正确' }, 400);
      }
      target = await env.DB.prepare(
        'SELECT id, username FROM users WHERE id = ?'
      ).bind(uid).first();
    } else {
      if (!/^[a-zA-Z0-9_]{3,20}$/.test(coUsername)) {
        return json({ error: '用户名格式不正确' }, 400);
      }
      target = await env.DB.prepare(
        'SELECT id, username FROM users WHERE username = ?'
      ).bind(coUsername).first();
    }
    if (!target) return json({ error: '用户不存在' }, 404);
    if (target.id === user.id) {
      return json({ error: '不能把自己添加为共同创作者' }, 400);
    }

    // 初始化 + 规范化
    if (!Array.isArray(record.coAuthors)) record.coAuthors = [];

    var normalized = [];
    record.coAuthors.forEach(function (ca) {
      if (typeof ca === 'string' && ca) {
        normalized.push({ name: ca, label: DEFAULT_LABEL });
      } else if (ca && ca.name) {
        var arr = Array.from(ca.label || DEFAULT_LABEL);
        if (arr.length > MAX_LABEL) arr = arr.slice(0, MAX_LABEL);
        var lbl = arr.join('');
        if (Array.from(lbl).length < MIN_LABEL) lbl = DEFAULT_LABEL;
        var entry = {
          name: ca.name,
          label: lbl
        };
        if (ca.id != null) entry.id = ca.id;
        if (ca.external) {
          entry.external = true;
          if (ca.avatar) entry.avatar = ca.avatar;
          if (Array.isArray(ca.links)) entry.links = ca.links;
        }
        normalized.push(entry);
      }
    });

    // 去重
    var exists = normalized.some(function (c) {
      if (c.id != null && target.id != null) return c.id === target.id;
      return c.name === target.username;
    });
    if (exists) {
      return json({ error: '该用户已是共同创作者' }, 409);
    }

    normalized.push({ name: target.username, id: target.id, label: label });
    record.coAuthors = normalized;

    // 写回 D1
    const token = await getInstallationToken(env);
    //  ⚠️ 已知限制：这里的"读-改-写"没有乐观锁。
    //     如果原作者在两个标签页同时添加共同创作者，后写的会覆盖前写的。
    //     场景极罕见，未加版本号。如未来需要，可在 pages 表加 version 列，
    //     upsertPage 加 WHERE version = ? 条件。
    await upsertPage(env, record);
    scheduleMirror(token, env, context);

    return json({
      success: true,
      username: target.username,
      label: label,
      coAuthors: normalized
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}