// GET /api/downloads/file?id=xxx
// 统计下载次数并 302 重定向到真实文件地址
import { json } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const id = url.searchParams.get('id');

  if (!id) return json({ error: '缺少 ID' }, 400);

  try {
    const record = await env.DB.prepare(
      "SELECT main_file_url, source_code_url FROM downloads WHERE id = ? AND status = 'approved'",
    )
      .bind(id)
      .first();

    if (!record) return json({ error: '资源不存在或未通过审核' }, 404);

    const targetUrl = record.main_file_url || record.source_code_url;
    if (!targetUrl) return json({ error: '暂无可用的下载链接' }, 404);

    // 异步增加下载次数，不阻塞重定向
    context.waitUntil(
      env.DB.prepare('UPDATE downloads SET download_count = download_count + 1 WHERE id = ?')
        .bind(id)
        .run(),
    );

    // 如果是站内本地文件（以 / 开头），拼上 origin；如果是外链则直接使用
    let finalUrl = targetUrl;
    if (targetUrl.startsWith('/')) {
      finalUrl = url.origin + targetUrl;
    }

    return Response.redirect(finalUrl, 302);
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
