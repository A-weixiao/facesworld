// ==============================================================
// functions/api/add-coauthor.js
// POST /api/add-coauthor
// body: { path, username? , userId?, label? }
//   · username / userId 二选一
//   · label 可选，2-5 字，留空默认「共同创作者」
// 只有页面原作者可以调用
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, safeUpdate
} from '../_lib/github.js';

const PAGES_FILE = 'pages.json';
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
  if (!/^[a-zA-Z0-9_\-%:\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (label.length < MIN_LABEL || label.length > MAX_LABEL) {
    return json({ error: '标签长度需 ' + MIN_LABEL + '-' + MAX_LABEL + ' 个字' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    const raw = await getFileRaw(token, PAGES_FILE);
    if (!raw) return json({ error: 'pages.json 不存在' }, 500);

    let pages;
    try { pages = JSON.parse(raw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 格式错误' }, 500);

    var idx = -1;
    for (var i = 0; i < pages.length; i++) {
      if (String(pages[i].path || '').replace(/^\//, '') === pagePath) {
        idx = i; break;
      }
    }
    if (idx === -1) return json({ error: '找不到该页面' }, 404);

    var record = pages[idx];

    // ★ 只允许原作者操作
    // ★ 缺 authorId 说明是老数据，显式报错，不要伪装成权限问题
    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }

    // ★ 只认 authorId；author 只是历史显示快照，用户名可被重新注册
    var isOwner = record.authorId === user.id;
    if (!isOwner) return json({ error: '只有原作者可以添加共同创作者' }, 403);

    // ★ 查找目标用户（支持 id 或 username）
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

    // 初始化数组
    if (!Array.isArray(record.coAuthors)) record.coAuthors = [];

    // 检查是否已存在（兼容字符串和对象两种格式）
    var alreadyExists = record.coAuthors.some(function(ca) {
      var n = typeof ca === 'string' ? ca : (ca && ca.name);
      return n === target.username;
    });
    if (alreadyExists) {
      return json({ error: '该用户已是共同创作者' }, 409);
    }

    // ★ safeUpdate 写回（自动重试）
    var finalCoAuthors = null;
    await safeUpdate(
      token,
      PAGES_FILE,
      function(pagesList) {
        var rec = null;
        for (var i = 0; i < pagesList.length; i++) {
          if (String(pagesList[i].path || '').replace(/^\//, '') === pagePath) {
            rec = pagesList[i];
            break;
          }
        }
        if (!rec) throw new Error('页面记录消失');
        if (!Array.isArray(rec.coAuthors)) rec.coAuthors = [];

        // ★ 统一规范化成对象格式（兼容历史字符串数组）
        var normalized = [];
        rec.coAuthors.forEach(function(ca) {
          if (typeof ca === 'string' && ca) {
            normalized.push({ name: ca, label: DEFAULT_LABEL });   // 无 id 的老记录
          } else if (ca && ca.name) {
            var entry = {
              name: ca.name,
              label: (ca.label || DEFAULT_LABEL).slice(0, MAX_LABEL)
            };
            if (ca.id != null) entry.id = ca.id;   // 保留已有 id
            normalized.push(entry);
          }
        });

        // 去重
        var exists = normalized.some(function(c) {
          if (c.id != null && target.id != null) return c.id === target.id;
          return c.name === target.username;
        });
        if (!exists) {
          normalized.push({ name: target.username, id: target.id, label: label });
        }
        rec.coAuthors = normalized;
        finalCoAuthors = normalized;
        return formatJsonArray(pagesList);
      },
      'Add co-author ' + target.username + ' to ' + pagePath
    );

    return json({
      success: true,
      username: target.username,
      label: label,
      coAuthors: finalCoAuthors
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}