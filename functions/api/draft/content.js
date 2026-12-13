// GET  /api/draft/content?path=drafts/xxx   读取草稿原文
// POST /api/draft/content  { path, content }  保存草稿
// 权限：草稿作者本人 / 站长
//
// 数据源为 D1；草稿 HTML 文件仍存储于 GitHub。

import { getUserFromRequest, json } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, getFileRaw, getFileMeta, putFile } from '../../_lib/github.js';
import { getDraft } from '../../_lib/drafts.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';

const MAX_CONTENT = 500 * 1024;

function isValidDraftPath(p) {
  return /^drafts\/(?:theme_)?[a-z0-9_\-]+(?:\.css)?\.html$/i.test(p);
}

async function checkDraftAuth(env, draftPath, user) {
  // 板式展示页由系统生成，禁止任何人编辑
  if (/^drafts\/theme_[a-z0-9-]+\.html$/.test(draftPath)) {
    return { ok: false, reason: '板式展示页不可编辑' };
  }

  const rec = await getDraft(env, draftPath);

  // 不在索引中时仅站长可编辑
  if (!rec) {
    if (user.is_owner) return { ok: true, record: null };
    return { ok: false, reason: '该草稿不在索引中，仅站长可编辑' };
  }

  if (rec.authorId == null) {
    return { ok: false, reason: '此草稿缺少 authorId' };
  }
  if (rec.authorId !== user.id && !user.is_owner) {
    return { ok: false, reason: '只能编辑自己的草稿' };
  }
  return { ok: true, record: rec };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const url = new URL(request.url);
  const draftPath = (url.searchParams.get('path') || '').trim();
  if (!isValidDraftPath(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const auth = await checkDraftAuth(env, draftPath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const token = await getInstallationToken(env);
    const content = await getFileRaw(token, draftPath);
    if (content === null) return json({ error: '草稿文件不存在' }, 404);

    return json({
      path: draftPath,
      content: content,
      title: (auth.record && auth.record.title) || null,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  // 保存草稿的限流。每次保存都是一次 GitHub 提交，编辑器自动保存
  // 撞上脚本会把仓库历史刷成噪音。阈值放宽到 60 次/分钟，正常手写
  // 远到不了，脚本会立刻被拦。
  const rl = await checkRateLimit(env, 'draft-save:' + user.id, 60 * 1000, 60, context);
  if (!rl.ok) {
    return json({ error: '保存过于频繁，请稍后再试' }, 429);
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const draftPath = String(body.path || '').trim();
  const content = String(body.content == null ? '' : body.content);

  if (!isValidDraftPath(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (content.length > MAX_CONTENT) {
    return json({ error: '内容过大（上限 500 KB）' }, 413);
  }

  try {
    const auth = await checkDraftAuth(env, draftPath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    // 先确认文件真的存在，再动审核记录。
    //
    // 原先这里弄反了：先删 draft_reviews 的 pending 行，再 getFileMeta 验证
    // 文件存在。文件已经被删/被移走时（站长手删、并发发布、cleanup 误删），
    // 作者收到「草稿文件不存在」，但**审核记录已经没了** —— 审核员队列里
    // 那条静默消失，作者重新上传后得再提交一次才能回到队列。
    //
    // 顺序改成"能写才撤审"，语义也更直白。
    const token = await getInstallationToken(env);
    const meta = await getFileMeta(token, draftPath);
    if (!meta) return json({ error: '草稿文件不存在' }, 404);

    // 草稿处于审核中时自动撤回审核，允许作者继续修改。
    // 撤回后审核员点击"通过"时将找不到记录而返回 404，不会误发布。
    let withdrawn = false;
    try {
      const pending = await env.DB.prepare(
        "SELECT id FROM draft_reviews WHERE draft_path = ? AND status = 'pending'",
      )
        .bind(draftPath)
        .first();
      if (pending) {
        await env.DB.prepare(
          "DELETE FROM draft_reviews WHERE draft_path = ? AND status = 'pending'",
        )
          .bind(draftPath)
          .run();
        withdrawn = true;
      }
    } catch (e) {
      console.warn('[draft-content] 撤回审核失败:', e.message);
    }

    await putFile(
      token,
      draftPath,
      content,
      'Edit draft: ' +
        draftPath +
        ' (by ' +
        user.username +
        ')' +
        (withdrawn ? ' [review withdrawn]' : ''),
      meta.sha,
    );

    return json({
      success: true,
      path: draftPath,
      withdrawnReview: withdrawn,
    });
  } catch (e) {
    // 乐观锁冲突要给 409，不能报 500。
    //
    // putFile 带 meta.sha 做条件更新，两个标签页同时编辑时后保存的一方会拿到
    // ConflictError。原先这里统一 500 + safeErrorText，而 ConflictError 的
    // message 是中文（「文件已被他人修改：drafts/x.html」），safeErrorText
    // 对中文原样透传 —— 用户看到的是 500，无法分辨"我撞车了"还是"服务器坏了"，
    // 前端也没有对应分支。page/content.js 早就把这条映射成 409，这里跟上。
    if (e && e.name === 'ConflictError') {
      return json({ error: '草稿已被他人修改，请刷新页面获取最新版本后再编辑。' }, 409);
    }
    return json({ error: safeErrorText(e) }, 500);
  }
}
