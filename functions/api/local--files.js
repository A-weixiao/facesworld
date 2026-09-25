// ==============================================================
// functions/api/local--files.js
// GET  /api/local--files              列出所有图片
// POST /api/local--files              上传图片
//   body: { name, image: 'data:image/png;base64,...' }
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, listDir, putBinaryFile, getFileMeta
} from '../_lib/github.js';
import { checkRateLimit } from '../_lib/ratelimit.js';

const CACHE_TTL = 60;
const MAX_BYTES = 5 * 1024 * 1024;
const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

// ---------- GET ----------
export async function onRequestGet(context) {
  const { request, env } = context;

  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/local--files', request.url).toString(), {
    method: 'GET'
  });

  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return new Response(await cached.text(), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=' + CACHE_TTL,
          'X-Cache': 'HIT'
        }
      });
    }
  } catch (e) {}

  try {
    const token = await getInstallationToken(env);
    const list = await listDir(token, 'local--files');
    if (!Array.isArray(list)) {
      return json({ files: [] });
    }

    var files = list
      .filter(function (f) { return f && f.type === 'file' && f.name && IMG_EXT_RE.test(f.name); })
      .map(function (f) {
        return { name: f.name, url: '/local--files/' + f.name, size: f.size || 0 };
      });

    files.sort(function (a, b) { return a.name.localeCompare(b.name, 'zh-CN'); });

    const response = new Response(JSON.stringify({ files: files }), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=' + CACHE_TTL,
        'X-Cache': 'MISS'
      }
    });
    try { context.waitUntil(cache.put(cacheKey, response.clone())); } catch (e) {}
    return response;
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// ---------- POST ----------
export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  //  限流：每人每天 20 张
  const rl = await checkRateLimit(env, 'lfup:' + user.id, 24 * 60 * 60 * 1000, 20);
  if (!rl.ok) {
    return json({ error: '今日上传已达上限（20 张/天）' }, 429);
  }

  var cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 8 * 1024 * 1024) {
    return json({ error: '请求过大' }, 413);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  var rawName = String(body.name || '').trim();
  var dataUrl = String(body.image || '');

  if (!rawName) return json({ error: '缺少文件名' }, 400);
  rawName = rawName.replace(/[\/\\?%*:|"<>]/g, '_').trim();

  var m = rawName.match(/\.(png|jpe?g|gif|webp|svg)$/i);
  if (!m) {
    return json({ error: '只支持 png / jpg / gif / webp / svg' }, 400);
  }

  var dm = dataUrl.match(/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/);
  if (!dm) {
    return json({ error: '图片格式不支持' }, 400);
  }
  var base64 = dm[2];
  var approxBytes = Math.floor(base64.length * 3 / 4);
  if (approxBytes > MAX_BYTES) {
    return json({ error: '图片不能超过 5MB（当前约 ' + Math.round(approxBytes / 1024) + 'KB）' }, 400);
  }

  var filePath = 'local--files/' + rawName;

  try {
    const token = await getInstallationToken(env);
    const existing = await getFileMeta(token, filePath);
    if (existing) {
      return json({ error: '同名文件已存在：' + rawName }, 409);
    }

    await putBinaryFile(
      token,
      filePath,
      base64,
      'Upload local file: ' + rawName + ' (by ' + user.username + ')'
    );

    // 失效缓存
    try {
      const cacheKey = new Request(new URL('/api/local--files', request.url).toString(), { method: 'GET' });
      await cache.delete(cacheKey);
    } catch (e) {}

    return json({
      success: true,
      name: rawName,
      url: '/local--files/' + rawName
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}