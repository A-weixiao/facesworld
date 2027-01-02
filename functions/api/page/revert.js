// POST /api/page/revert  { path, sha }
// 权限：页面作者本人 / 站长
// 用途：将页面回滚到指定历史版本
//
// 回滚以新 commit 的形式写入，不覆盖历史。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, getFileMeta, getFileAtRef, putFile } from '../../_lib/github.js';
import { getPage } from '../../_lib/pages.js';

export async function onRequest(context) {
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
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
