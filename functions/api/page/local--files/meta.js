import { json } from '../../../_lib/auth.js';
import { safeErrorText } from '../../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const namesStr = url.searchParams.get('names');

  if (!namesStr) return json({ items: [] });

  // 前端传过来的是没有扩展名的（如 "xxx"），但数据库里存的是 "xxx.jpg"
  // 所以用 LIKE 匹配
  const names = namesStr.split(',').slice(0, 20); // 限制最多查 20 张

  try {
    const placeholders = names.map(() => 'name = ?').join(' OR ');
    const binds = names;

    const res = await env.DB.prepare(
      `SELECT name, license_meta FROM local_files WHERE ${placeholders}`,
    )
      .bind(...binds)
      .all();

    const items = (res.results || []).map((r) => {
      let meta = {};
      try {
        meta = JSON.parse(r.license_meta || '{}');
      } catch (e) {}
      return {
        name: r.name,
        author: meta.author || '',
        license: meta.license || '',
        source: meta.source || '',
        note: meta.note || '',
      };
    });

    return json({ items });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
