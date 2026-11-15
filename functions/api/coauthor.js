// POST /api/coauthor  { action: 'add' | 'remove', ... }
// 权限：页面原作者
//
//   add:    { path, username? | userId?, label? }
//   remove: { path, name, userId? }
//
// 标签长度按码点计数：emoji 与扩展 CJK 均计为 1 个字。
//
// 路径校验使用 _lib/util.js 的 isValidPagePath，自动覆盖所有已登记的
// 子站前缀。新增子站时无需修改本文件。

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { getPage, upsertPage, scheduleMirror } from '../_lib/pages.js';
import { isValidPagePath } from '../_lib/util.js';

const DEFAULT_LABEL = '共同创作者';
const MIN_LABEL = 2;
const MAX_LABEL = 5;

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const action = String(body.action || '').trim();
  if (action === 'add') return handleAdd(context, user, body);
  if (action === 'remove') return handleRemove(context, user, body);
  return json({ error: 'action 必须是 add 或 remove' }, 400);
}

async function handleAdd(context, user, body) {
  const { env } = context;

  const pagePath = (body.path || '').trim().replace(/^\//, '');
  const coUsername = (body.username || '').trim();
  const coUserId = body.userId;
  const rawLabel = (body.label || '').trim();
  const label = rawLabel || DEFAULT_LABEL;

  if (!pagePath) return json({ error: '参数不完整' }, 400);
  if (!coUsername && coUserId == null) {
    return json({ error: '请提供用户名或用户 ID' }, 400);
  }
  if (!isValidPagePath(pagePath) || pagePath.indexOf('..') !== -1) {
    return json({ error: '路径不合法' }, 400);
  }
  const labelLen = Array.from(label).length;
  if (labelLen < MIN_LABEL || labelLen > MAX_LABEL) {
    return json({ error: '标签长度需 ' + MIN_LABEL + '-' + MAX_LABEL + ' 个字' }, 400);
  }

  try {
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }
    if (record.authorId !== user.id) {
      return json({ error: '只有原作者可以添加共同创作者' }, 403);
    }

    let target;
    if (coUserId != null) {
      const uid = Number(coUserId);
      if (!Number.isFinite(uid) || uid <= 0 || uid !== Math.floor(uid)) {
        return json({ error: '用户 ID 格式不正确' }, 400);
      }
      target = await env.DB.prepare('SELECT id, username FROM users WHERE id = ?')
        .bind(uid)
        .first();
    } else {
      if (!/^[a-zA-Z0-9_]{3,20}$/.test(coUsername)) {
        return json({ error: '用户名格式不正确' }, 400);
      }
      target = await env.DB.prepare('SELECT id, username FROM users WHERE username = ?')
        .bind(coUsername)
        .first();
    }
    if (!target) return json({ error: '用户不存在' }, 404);
    if (target.id === user.id) {
      return json({ error: '不能把自己添加为共同创作者' }, 400);
    }

    if (!Array.isArray(record.coAuthors)) record.coAuthors = [];

    // 规范化：早期的纯字符串条目升级为 { name, label }
    const normalized = [];
    record.coAuthors.forEach(function (ca) {
      if (typeof ca === 'string' && ca) {
        normalized.push({ name: ca, label: DEFAULT_LABEL });
      } else if (ca && ca.name) {
        let arr = Array.from(ca.label || DEFAULT_LABEL);
        if (arr.length > MAX_LABEL) arr = arr.slice(0, MAX_LABEL);
        let lbl = arr.join('');
        if (Array.from(lbl).length < MIN_LABEL) lbl = DEFAULT_LABEL;
        const entry = { name: ca.name, label: lbl };
        if (ca.id != null) entry.id = ca.id;
        if (ca.external) {
          entry.external = true;
          if (ca.avatar) entry.avatar = ca.avatar;
          if (Array.isArray(ca.links)) entry.links = ca.links;
        }
        normalized.push(entry);
      }
    });

    const exists = normalized.some(function (c) {
      if (c.id != null && target.id != null) return c.id === target.id;
      return c.name === target.username;
    });
    if (exists) {
      return json({ error: '该用户已是共同创作者' }, 409);
    }

    normalized.push({ name: target.username, id: target.id, label: label });
    record.coAuthors = normalized;

    const token = await getInstallationToken(env);
    await upsertPage(env, record);
    scheduleMirror(token, env, context);

    return json({
      success: true,
      username: target.username,
      label: label,
      coAuthors: normalized,
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

async function handleRemove(context, user, body) {
  const { env } = context;

  const pagePath = (body.path || '').trim().replace(/^\//, '');
  const targetName = (body.name || '').trim();
  const targetId = body.userId;

  if (!pagePath || !targetName) {
    return json({ error: '参数不完整' }, 400);
  }
  if (!isValidPagePath(pagePath) || pagePath.indexOf('..') !== -1) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }
    if (record.authorId !== user.id) {
      return json({ error: '只有原作者可以移除共同创作者' }, 403);
    }

    if (targetId != null && record.authorId === targetId) {
      return json({ error: '不能移除原作者' }, 400);
    }
    if (targetId == null && record.author === targetName) {
      return json({ error: '不能移除原作者' }, 400);
    }

    if (!Array.isArray(record.coAuthors)) record.coAuthors = [];
    const before = record.coAuthors.length;

    record.coAuthors = record.coAuthors.filter(function (ca) {
      if (!ca) return false;
      if (typeof ca === 'string') return ca !== targetName;
      if (!ca.name || ca.name !== targetName) return true;
      if (targetId != null && ca.id != null && ca.id !== targetId) return true;
      return false;
    });

    const removed = record.coAuthors.length < before;
    if (!removed) {
      return json({ error: '该用户不是共同创作者' }, 404);
    }

    await upsertPage(env, record);
    scheduleMirror(token, env, context);

    return json({ success: true, coAuthors: record.coAuthors });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// Pages 部署兼容：只导出 onRequestPost 的路由在本站的构建形态下不会被
// 注册（实测 POST 返回 404），而导出 onRequest 的路由正常。此处补一个
// 方法感知的分发入口，避免把 GET 也错误地送进 POST 处理器。
export async function onRequest(context) {
  const method = context.request.method;
  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return onRequestPost(context);
}
