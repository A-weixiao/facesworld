// POST /api/set-tags  { path, addTags: [...], removeTags: [...] }
// 页面作者本人或站长可操作。
// - 移除：直接生效
// - 添加：已被其他页面用过的标签 → 直接生效
//         新标签 → 写入 tag_reviews 表，等管理员审核
// - 禁止添加 "保留页" / "旧页面"

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import { getPage, upsertPage, scheduleMirror } from '../_lib/pages.js';
import { getDraft, upsertDraft } from '../_lib/drafts.js';
import { getInstallationToken } from '../_lib/github.js';
import { sendMessage } from '../_lib/messages.js';

// 标签里包含"旧"或"保留"即视为保留标签 —— 防止"旧页面A"、"保留页2"
// 之类的相似标签绕过限制。
const RESERVED_KEYWORDS = ['旧', '保留'];

function isReservedTag(tag) {
  for (let i = 0; i < RESERVED_KEYWORDS.length; i++) {
    if (tag.indexOf(RESERVED_KEYWORDS[i]) !== -1) return true;
  }
  return false;
}
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 30;

function genId() {
  return 'tr-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const rawPath = String(body.path || '').trim().replace(/^\//, '');

  // 草稿路径 → 走草稿改标签（不审核）
  if (/^drafts\/[a-z0-9-]+\.html?$/i.test(rawPath)) {
    return handleDraftTags(context, user, rawPath);
  }

  const pagePath = rawPath;
  if (!/^(?:sandbox\/)?[a-zA-Z0-9_\-\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  const addTags = Array.isArray(body.addTags)
    ? body.addTags.map(function (t) { return String(t || '').trim(); }).filter(Boolean)
    : [];
  const removeTags = Array.isArray(body.removeTags)
    ? body.removeTags.map(function (t) { return String(t || '').trim(); }).filter(Boolean)
    : [];

  if (!addTags.length && !removeTags.length) {
    return json({ error: '没有要修改的标签' }, 400);
  }

  // 标签字符白名单：中文、字母、数字、下划线、连字符
  // 防止视觉欺骗（如 ", "、"新\t标签"、"新\n标签"）
  const TAG_CHAR_RE = /^[\u4e00-\u9fa5a-zA-Z0-9_\-]+$/;

  for (let i = 0; i < addTags.length; i++) {
    const t = addTags[i];
    if (t.length > MAX_TAG_LENGTH) {
      return json({ error: '标签「' + t + '」超过 ' + MAX_TAG_LENGTH + ' 个字' }, 400);
    }
    if (!TAG_CHAR_RE.test(t)) {
      return json({ error: '标签「' + t + '」包含不允许的字符。只支持中文、字母、数字、下划线、连字符' }, 400);
    }
    if (isReservedTag(t)) {
      return json({ error: '标签「' + t + '」包含保留字样，不能添加' }, 400);
    }
  }

  try {
    const page = await getPage(env, pagePath);
    if (!page) return json({ error: '找不到该页面' }, 404);

    if (page.authorId == null) {
      return json({ error: '此页面缺少 authorId' }, 400);
    }
    const isAuthor = page.authorId === user.id;
    const isOwner = user.is_owner === true;
    if (!isAuthor && !isOwner) {
      return json({ error: '只有原作者或站长可以修改标签' }, 403);
    }

    const currentTags = Array.isArray(page.tags) ? page.tags.slice() : [];
    const currentSet = {};
    currentTags.forEach(function (t) { currentSet[t] = 1; });

    // 1) 移除标签 —— 直接生效
    const removed = [];
    removeTags.forEach(function (t) {
      if (currentSet[t]) {
        removed.push(t);
        delete currentSet[t];
      }
    });

    // 2) 添加标签 —— 区分"已有"和"新标签"
    const appliedAdds = [];
    const pendingAdds = [];

    for (let i = 0; i < addTags.length; i++) {
      const t = addTags[i];
      if (currentSet[t]) continue; // 已存在，跳过

      // 查这个标签是否被任何页面使用过
      const exist = await env.DB.prepare(
        "SELECT 1 FROM pages WHERE tags LIKE ? LIMIT 1"
      ).bind('%"' + t + '"%').first();

      if (exist) {
        appliedAdds.push(t);
        currentSet[t] = 1;
      } else {
        // 检查是否已有同页同标签的待审记录
        const dup = await env.DB.prepare(
          "SELECT id FROM tag_reviews WHERE page_path = ? AND tag = ? AND status = 'pending'"
        ).bind('/' + pagePath, t).first();
        if (dup) continue;

        pendingAdds.push(t);
      }
    }

    // 3) 应用直接生效的部分
    const newTags = Object.keys(currentSet);
    if (newTags.length > MAX_TAGS) {
      return json({ error: '标签总数不能超过 ' + MAX_TAGS + ' 个' }, 400);
    }

    if (removed.length || appliedAdds.length) {
      page.tags = newTags;
      await upsertPage(env, page);

      const token = await getInstallationToken(env);
      scheduleMirror(token, env, context);
    }

    // 4) 写入待审记录 + 通知审核员
    for (let i = 0; i < pendingAdds.length; i++) {
      const t = pendingAdds[i];
      const id = genId();
      await env.DB.prepare(
        "INSERT INTO tag_reviews (id, page_path, tag, author_id, author_name, status, created_at) " +
        "VALUES (?, ?, ?, ?, ?, 'pending', ?)"
      ).bind(id, '/' + pagePath, t, user.id, user.username, Date.now()).run();
    }

    if (pendingAdds.length) {
      try {
        const reviewers = await env.DB.prepare(
          "SELECT id FROM users WHERE (is_admin = 1 OR is_owner = 1) AND id != ? " +
          "ORDER BY last_active_at DESC LIMIT 2"
        ).bind(user.id).all();

        const origin = new URL(request.url).origin;
        const reviewUrl = origin + '/review';
        const msg = '有新的标签待审核：\n\n' +
          '页面：' + pagePath + '\n' +
          '标签：' + pendingAdds.join('、') + '\n' +
          '申请者：' + user.username + '\n' +
          '审核链接：' + reviewUrl;

        for (let i = 0; i < (reviewers.results || []).length; i++) {
          context.waitUntil(sendMessage(env, reviewers.results[i].id, msg, null));
        }
      } catch (e) {
        console.warn('[set-tags] 通知失败:', e.message);
      }
    }

    return json({
      success: true,
      tags: newTags,
      applied: appliedAdds,
      pending: pendingAdds,
      removed: removed
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// ============================================================
// 草稿改标签：直接写 drafts 表，不审核
// 理由：草稿是作者自己的东西，标签可以随时改。
// 提交审核时，标签会连同页面一起被审核员看到——
// 发布时如果标签不合法，审核员会拒绝整个草稿。
// ============================================================
async function handleDraftTags(context, user, draftPath) {
  const { env } = context;

  try {
    const record = await getDraft(env, draftPath);
    if (!record) return json({ error: '找不到该草稿' }, 404);
    if (record.authorId == null) {
      return json({ error: '草稿缺少 authorId' }, 400);
    }
    if (record.authorId !== user.id && !user.is_owner) {
      return json({ error: '只能改自己的草稿' }, 403);
    }

    const addTags = Array.isArray(context.body.addTags)
      ? context.body.addTags.map(function (t) { return String(t || '').trim(); }).filter(Boolean)
      : [];
    const removeTags = Array.isArray(context.body.removeTags)
      ? context.body.removeTags.map(function (t) { return String(t || '').trim(); }).filter(Boolean)
      : [];

    if (!addTags.length && !removeTags.length) {
      return json({ error: '没有要修改的标签' }, 400);
    }

    // 字符白名单 + 长度
    const TAG_CHAR_RE = /^[\u4e00-\u9fa5a-zA-Z0-9_\-]+$/;
    for (let i = 0; i < addTags.length; i++) {
      const t = addTags[i];
      if (t.length > MAX_TAG_LENGTH) {
        return json({ error: '标签「' + t + '」超过 ' + MAX_TAG_LENGTH + ' 个字' }, 400);
      }
      if (!TAG_CHAR_RE.test(t)) {
        return json({ error: '标签「' + t + '」包含不允许的字符' }, 400);
      }
      if (isReservedTag(t)) {
        return json({ error: '标签「' + t + '」包含保留字样，不能添加' }, 400);
      }
    }

    const currentTags = Array.isArray(record.tags) ? record.tags.slice() : [];
    const currentSet = {};
    currentTags.forEach(function (t) { currentSet[t] = 1; });

    // 移除
    const removed = [];
    removeTags.forEach(function (t) {
      if (currentSet[t]) {
        removed.push(t);
        delete currentSet[t];
      }
    });

    // 添加（直接通过，不审核）
    const added = [];
    for (let i = 0; i < addTags.length; i++) {
      const t = addTags[i];
      if (currentSet[t]) continue;
      currentSet[t] = 1;
      added.push(t);
    }

    const newTags = Object.keys(currentSet);

    // 更新 drafts 表
    record.tags = newTags;
    await upsertDraft(env, record);

    return json({
      success: true,
      tags: newTags,
      applied: added,      // 前端读这个字段判断"是否要提示审核"
      pending: [],         // 草稿永远不会 pending
      removed: removed
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}