// POST /api/page-revert  { path, sha }
// 权限：页面作者本人 / 站长
// 用途：将页面回滚到指定历史版本
//
// 回滚以新 commit 的形式写入，不覆盖历史。

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import { getInstallationToken, getFileMeta, getFileAtRef, putFile } from '../_lib/github.js';
import { getPage } from '../_lib/pages.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const pagePath = String(body.path || '')
    .trim()
    .replace(/^\//, '');
  const sha = String(body.sha || '').trim();

  if (!/^(?:sandbox\/)?[a-z0-9_\-]+\.html?$/i.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (!/^[a-f0-9]{7,40}$/i.test(sha)) {
    return json({ error: 'sha 不合法' }, 400);
  }

  try {
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '页面不存在' }, 404);

    const isAuthor = record.authorId === user.id;
    const isOwner = user.is_owner === true;
    if (!isAuthor && !isOwner) {
      return json({ error: '只有原作者或站长可以回滚' }, 403);
    }

    const token = await getInstallationToken(env);

    // 1. 读取历史版本内容
    const oldContent = await getFileAtRef(token, pagePath, sha);
    if (oldContent === null) {
      return json({ error: '该版本不存在' }, 404);
    }

    // 2. 读取当前文件 meta，取得 sha 作为乐观锁
    const meta = await getFileMeta(token, pagePath);
    if (!meta) return json({ error: '当前文件不存在' }, 404);

    // 3. 写回历史内容。commit message 注明回滚目标版本。
    await putFile(
      token,
      pagePath,
      oldContent,
      'Revert: ' + pagePath + ' → ' + sha.slice(0, 7) + ' (by ' + user.username + ')',
      meta.sha,
    );

    return json({
      success: true,
      path: pagePath,
      revertedTo: sha.slice(0, 7),
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// Pages 兼容入口。
//
// 背景：本站在当前部署形态下，只导出 onRequestPost 的路由不会被注册
// （实测 POST 返回 404）；导出 onRequest 的路由正常。
//
// 因此统一用 onRequest 承接，直接转发给 onRequestPost。这里刻意不做
// 方法判断：此前加过"非 POST 返回 405"的分支，但 context.request.method
// 在该运行时下未能稳定取到，导致所有写请求被误判成 405（全站写操作
// 不可用）。直接转发则不存在这个风险——GET 进入处理器后会因请求体为空
// 返回 400，没有任何副作用。
export async function onRequest(context) {
  return onRequestPost(context);
}
