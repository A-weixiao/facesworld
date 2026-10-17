// POST /api/tag-review-decision  { id, decision: 'approve'|'reject', reason? }
// 管理员 / 站长处理标签审核

import { json, requireModerator, readJsonBody } from '../_lib/auth.js';
import { getPage, upsertPage, scheduleMirror } from '../_lib/pages.js';
import { getInstallationToken } from '../_lib/github.js';
import { sendMessage } from '../_lib/messages.js';

const MAX_REASON = 500;

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireModerator(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const id = String(body.id || '').trim();
  const decision = String(body.decision || '').trim();
  const reason = String(body.reason || '').trim().slice(0, MAX_REASON);

  if (!/^tr-[a-zA-Z0-9\-]+$/.test(id)) {
    return json({ error: 'ID 不合法' }, 400);
  }
  if (decision !== 'approve' && decision !== 'reject') {
    return json({ error: 'decision 必须是 approve 或 reject' }, 400);
  }

  try {
    const row = await env.DB.prepare(
      'SELECT * FROM tag_reviews WHERE id = ?'
    ).bind(id).first();

    if (!row) return json({ error: '审核记录不存在' }, 404);
    if (row.status !== 'pending') {
      return json({ error: '该审核已处理' }, 409);
    }

    const now = Date.now();

    if (decision === 'reject') {
      await env.DB.prepare(
        "UPDATE tag_reviews SET status = 'rejected', decided_by = ?, decided_at = ?, reject_reason = ? WHERE id = ?"
      ).bind(user.id, now, reason || null, id).run();

      let msg = '您为页面「' + row.page_path + '」申请的标签「' + row.tag + '」未通过审核。';
      if (reason) msg += '\n\n原因：' + reason;
      context.waitUntil(sendMessage(env, row.author_id, msg, null));

      return json({ success: true, decision: 'reject' });
    }

    // approve
    const pagePath = String(row.page_path).replace(/^\//, '');

    // 乐观锁重试：防止两个管理员同时通过两个标签，互相覆盖
    let added = false;
    let pageMissing = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const freshPage = await getPage(env, pagePath);
      if (!freshPage) { pageMissing = true; break; }

      const tags = Array.isArray(freshPage.tags) ? freshPage.tags.slice() : [];

      // 已经有了 → 不重复添加
      if (tags.indexOf(row.tag) !== -1) { added = false; break; }

      tags.push(row.tag);
      const newTagsJson = JSON.stringify(tags);
      const originalTagsJson = JSON.stringify(freshPage.tags || []);

      // 只改 tags 字段；用 WHERE 做乐观锁
      const r = await env.DB.prepare(
        'UPDATE pages SET tags = ? WHERE path = ? AND tags = ?'
      ).bind(newTagsJson, '/' + pagePath, originalTagsJson).run();

      if (r.meta && r.meta.changes > 0) {
        added = true;
        break;
      }

      // 冲突 → 等一小会儿重试
      await new Promise(function (res) { setTimeout(res, 80 + Math.random() * 120); });
    }

    if (pageMissing) return json({ error: '页面不存在' }, 404);

    if (added) {
      const token = await getInstallationToken(env);
      scheduleMirror(token, env, context);
    }

    await env.DB.prepare(
      "UPDATE tag_reviews SET status = 'approved', decided_by = ?, decided_at = ? WHERE id = ?"
    ).bind(user.id, now, id).run();

    context.waitUntil(sendMessage(env, row.author_id,
      '您为页面「' + row.page_path + '」申请的标签「' + row.tag + '」已通过审核。',
      null
    ));

    return json({ success: true, decision: 'approve', tag: row.tag });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}