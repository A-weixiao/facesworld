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
