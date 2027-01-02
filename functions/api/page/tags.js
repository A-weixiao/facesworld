// POST /api/page/tags  { path, addTags: [...], removeTags: [...] }
// 权限：页面作者本人或站长（草稿：草稿作者本人或站长）
//
// 正式页面：
//   移除标签立即生效。
//   添加已被其他页面使用过的标签立即生效。
//   添加新标签写入 tag_reviews 表，等待管理员审核。
//   禁止添加含"旧"或"保留"字样的标签。
//
// 草稿：
//   标签直接写入 drafts 表，不审核。理由：草稿是作者自己的内容，
//   提交审核时标签会连同页面一起被审核员看到。
//
// 说明：草稿分支的正则不包含板式样式（drafts/xxx.css）与
// 板式展示页（drafts/theme_xxx.html）。板式的标签由系统生成，不开放
// 修改。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { getPage, upsertPage, scheduleMirror } from '../../_lib/pages.js';
import { getDraft, upsertDraft } from '../../_lib/drafts.js';
import { getInstallationToken } from '../../_lib/github.js';
import { sendMessage, getActiveReviewers } from '../../_lib/messages.js';
import { syncGroupTags } from '../../_lib/tag-share.js';
import { isValidPagePath, safeErrorText } from '../../_lib/util.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';

const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 30;

// 标签字符白名单：中文、字母、数字、下划线、连字符
const TAG_CHAR_RE = /^[\u4e00-\u9fa5a-z0-9_\-]+$/;

// 保留字样。标签中包含"旧"或"保留"即视为保留标签。
const RESERVED_KEYWORDS = ['旧', '保留'];

function isReservedTag(tag) {
  for (let i = 0; i < RESERVED_KEYWORDS.length; i++) {
    if (tag.indexOf(RESERVED_KEYWORDS[i]) !== -1) return true;
  }
  return false;
}

function genId() {
  return 'tr-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  // 改标签的限流。
  //
  // 新标签会写 tag_reviews 走审核，已有标签会同时改 pages/drafts 两张表
  // 并触发镜像。不加限流的话，脚本可以刷出成千上万条待审标签记录。
  const rl = await checkRateLimit(env, 'page-tags:' + user.id, 60 * 1000, 20, context);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const rawPath = String(body.path || '')
    .trim()
    .replace(/^\//, '');

  // 普通草稿改标签走草稿分支。板式草稿不在此列。
  if (/^drafts\/[a-z0-9-]+\.html$/i.test(rawPath)) {
    return handleDraftTags(context, user, rawPath, body);
  }

  const pagePath = rawPath;
  if (!isValidPagePath(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  const addTags = Array.isArray(body.addTags)
    ? body.addTags
        .map(function (t) {
          return String(t || '').trim();
        })
        .filter(Boolean)
    : [];
  const removeTags = Array.isArray(body.removeTags)
    ? body.removeTags
        .map(function (t) {
          return String(t || '').trim();
        })
        .filter(Boolean)
    : [];

  if (!addTags.length && !removeTags.length) {
    return json({ error: '没有要修改的标签' }, 400);
  }

  for (let i = 0; i < addTags.length; i++) {
    const t = addTags[i];
    if (t.length > MAX_TAG_LENGTH) {
      return json({ error: '标签「' + t + '」超过 ' + MAX_TAG_LENGTH + ' 个字' }, 400);
    }
    if (!TAG_CHAR_RE.test(t)) {
      return json(
        { error: '标签「' + t + '」包含不允许的字符。只支持中文、字母、数字、下划线、连字符' },
        400,
      );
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
    currentTags.forEach(function (t) {
      currentSet[t] = 1;
    });

    const removed = [];
    removeTags.forEach(function (t) {
      if (currentSet[t]) {
        removed.push(t);
        delete currentSet[t];
      }
    });

    const appliedAdds = [];
    const pendingAdds = [];

    for (let i = 0; i < addTags.length; i++) {
      const t = addTags[i];
      if (currentSet[t]) continue;

      const exist = await env.DB.prepare('SELECT 1 FROM pages WHERE tags LIKE ? LIMIT 1')
        .bind('%"' + t + '"%')
        .first();

      if (exist) {
        appliedAdds.push(t);
        currentSet[t] = 1;
      } else {
        const dup = await env.DB.prepare(
          "SELECT id FROM tag_reviews WHERE page_path = ? AND tag = ? AND status = 'pending'",
        )
          .bind('/' + pagePath, t)
          .first();
        if (dup) continue;

        // AI 同义词检测
        let similarTag = null;
        try {
          const existTagsRes = await env.DB.prepare(
            "SELECT DISTINCT tag FROM tag_reviews WHERE status = 'approved' LIMIT 50",
          ).all();
          const existTags = (existTagsRes.results || []).map((r) => r.tag);

          if (existTags.length > 0) {
            const prompt = `You are a wiki tag moderator. A user is trying to add a new tag: "${t}".\nHere is a list of existing tags: ${existTags.join(', ')}.\nIs "${t}" a synonym or highly similar to any existing tag? If yes, reply with the existing tag ONLY. If no, reply with "NONE".`;
            const aiRes = await env.AI.run('@cf/meta/llama-3-8b-instruct', { prompt: prompt });
            const ans = (aiRes.response || '').trim();
            if (ans !== 'NONE' && existTags.includes(ans)) {
              similarTag = ans;
            }
          }
        } catch (e) {
          console.warn('[set-tags] AI 同义词检测失败:', e.message);
        }

        if (similarTag) {
          return json(
            {
              error: `标签「${t}」与已有标签「${similarTag}」高度相似，系统已自动拦截。请直接使用「${similarTag}」。`,
            },
            400,
          );
        }

        pendingAdds.push(t);
      }
    }

    const newTags = Object.keys(currentSet);
    if (newTags.length > MAX_TAGS) {
      return json({ error: '标签总数不能超过 ' + MAX_TAGS + ' 个' }, 400);
    }

    if (removed.length || appliedAdds.length) {
      page.tags = newTags;
      await upsertPage(env, page);

      // 迭代页与主页面共用标签：整组一起更新。
      // 否则列表页按标签筛选时只会出现改了的那一页，part2 就漏了。
      const group = await syncGroupTags(env, pagePath, newTags);

      const token = await getInstallationToken(env);
      scheduleMirror(token, env, context);

      // 组内其它页面也要镜像一次，保持一致
      if (group.updated.length > 1) {
        console.log('[set-tags] 同步迭代组标签:', group.updated.join(', '));
      }
    }

    for (let i = 0; i < pendingAdds.length; i++) {
      const t = pendingAdds[i];
      const id = genId();
      await env.DB.prepare(
        'INSERT INTO tag_reviews (id, page_path, tag, author_id, author_name, status, created_at) ' +
          "VALUES (?, ?, ?, ?, ?, 'pending', ?)",
      )
        .bind(id, '/' + pagePath, t, user.id, user.username, Date.now())
        .run();
    }

    if (pendingAdds.length) {
      try {
        const reviewers = await getActiveReviewers(env, 'tag', user.id, 2);

        const origin = new URL(request.url).origin;
        const reviewUrl = origin + '/review';
        const msg =
          '有新的标签待审核：\n\n' +
          '页面：' +
          pagePath +
          '\n' +
          '标签：' +
          pendingAdds.join('、') +
          '\n' +
          '申请者：' +
          user.username +
          '\n' +
          '审核链接：' +
          reviewUrl;

        for (let i = 0; i < reviewers.length; i++) {
          context.waitUntil(sendMessage(env, reviewers[i].id, msg, null));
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
      removed: removed,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

async function handleDraftTags(context, user, draftPath, body) {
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

    const addTags = Array.isArray(body.addTags)
      ? body.addTags
          .map(function (t) {
            return String(t || '').trim();
          })
          .filter(Boolean)
      : [];
    const removeTags = Array.isArray(body.removeTags)
      ? body.removeTags
          .map(function (t) {
            return String(t || '').trim();
          })
          .filter(Boolean)
      : [];

    if (!addTags.length && !removeTags.length) {
      return json({ error: '没有要修改的标签' }, 400);
    }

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
    currentTags.forEach(function (t) {
      currentSet[t] = 1;
    });

    const removed = [];
    removeTags.forEach(function (t) {
      if (currentSet[t]) {
        removed.push(t);
        delete currentSet[t];
      }
    });

    const added = [];
    for (let i = 0; i < addTags.length; i++) {
      const t = addTags[i];
      if (currentSet[t]) continue;
      currentSet[t] = 1;
      added.push(t);
    }

    const newTags = Object.keys(currentSet);

    record.tags = newTags;
    await upsertDraft(env, record);

    // 草稿同样支持迭代页：整组一起更新，避免发布后标签不一致
    await syncGroupTags(env, record.path, newTags);

    return json({
      success: true,
      tags: newTags,
      applied: added,
      pending: [],
      removed: removed,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
