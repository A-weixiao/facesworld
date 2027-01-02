// GET  /api/page/local--files  列出已通过的图片（含审核员可见的待审核项）
// POST /api/page/local--files  上传图片，经过 AI 或人工审核后入库
// 权限：GET 公开；POST 需登录
// Cache: 15 秒

import { cachedJson } from '../../_lib/cache.js';
import { safeErrorText } from '../../_lib/util.js';
import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody, checkContentLength } from '../../_lib/http.js';
import {
  getInstallationToken,
  listDir,
  putBinaryFile,
  getFileMeta,
  deleteFile,
} from '../../_lib/github.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';
import { sendMessage, getActiveReviewers } from '../../_lib/messages.js';

const MAX_BYTES = 5 * 1024 * 1024;
const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

// 选取审核员候选。
//
// 站长（is_owner = 1）也应作为候选：transfer-owner.js 会将站长设为
// is_admin = 0，若仅查询 is_admin 将漏掉站长。在"只有站长没有管理员"
// 的站点上，仅查 is_admin 会导致上传时提示"暂无可用审核员"。
function pickReviewers(env, userId) {
  return env.DB.prepare(
    'SELECT id, username FROM users WHERE (is_admin = 1 OR is_owner = 1) AND id != ? ' +
      'ORDER BY last_active_at DESC LIMIT 2',
  )
    .bind(userId)
    .all();
}

// AI 视觉与安全检测
// 使用免费的 Workers AI 模型判断色情、暴恐、血腥等内容
async function aiModerate(env, base64, mimeType) {
  if (!env || !env.AI) {
    console.warn('[AI Moderation] 未配置 AI 绑定，跳过 AI 审核');
    return { safe: false, reason: '无 AI 绑定' };
  }

  // SVG 不走 AI，但**必须走人工审核**。
  //
  // 原先这里是 `return { safe: true }` —— SVG 既不过 AI 也不过人工，
  // 直接自动上线写入 local--files/。而 SVG 是代码：一个带 <script> 或
  // onload 的 SVG 被同源打开，就是以站点身份执行任意 JS（可携带 cookie
  // 调任何写接口）。这是同源存储型 XSS 通道。
  //
  // 视觉模型看不懂矢量代码，所以不能交给 AI 判；正确做法是转人工队列。
  if (mimeType === 'svg+xml') {
    return { safe: false, reason: 'SVG 需人工审核' };
  }

  const dataUrl = `data:${mimeType};base64,${base64}`;
  const prompt =
    "Analyze this image. Does it contain explicit nudity, sexual content, extreme violence, gore, or blood? Answer with ONLY 'SAFE' or 'UNSAFE' and a brief reason.";

  try {
    const response = await env.AI.run('@cf/llava-hf/llava-1.5-7b-hf', {
      image: dataUrl,
      prompt: prompt,
      max_tokens: 50,
    });

    const text = (response.description || '').toLowerCase();
    const unsafeKeywords = ['unsafe', 'nudity', 'sexual', 'violence', 'gore', 'blood', 'explicit'];
    const isUnsafe = text.includes('unsafe') || unsafeKeywords.some((k) => text.includes(k));

    return { safe: !isUnsafe, reason: response.description };
  } catch (e) {
    console.warn('[AI Moderation] 调用失败，转为人工审核:', e.message);
    return { safe: false, reason: 'AI 故障' }; // 出错时保守转人工
  }
}

export async function onRequestGet(context) {
  const { env } = context;
  // 保留 v=3 以避开旧缓存
  const cacheKey = '/api/page/local--files?v=3';

  return cachedJson(context, cacheKey, 15, async () => {
    const token = await getInstallationToken(env);
    const list = await listDir(token, 'local--files');
    const rawFiles = Array.isArray(list)
      ? list
          .filter((f) => f && f.type === 'file' && f.name && IMG_EXT_RE.test(f.name))
          .map((f) => ({ name: f.name, url: '/local--files/' + f.name, size: f.size || 0 }))
      : [];
    rawFiles.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

    // 查询上传者信息。local_files 记录可能缺失（历史图片），
    // 缺失时 uploaderId 与 uploaderName 返回 null。
    const uploaderMap = {};
    if (rawFiles.length) {
      try {
        const names = rawFiles.map((f) => f.name);
        const CHUNK = 200;
        for (let i = 0; i < names.length; i += CHUNK) {
          const slice = names.slice(i, i + CHUNK);
          const ph = slice.map(() => '?').join(',');
          const rows = await env.DB.prepare(
            'SELECT name, uploader_id, uploader_name FROM local_files WHERE name IN (' + ph + ')',
          )
            .bind(...slice)
            .all();
          (rows.results || []).forEach(function (r) {
            uploaderMap[r.name] = { uploaderId: r.uploader_id, uploaderName: r.uploader_name };
          });
        }
      } catch (e) {
        console.warn('[local--files] 查 uploader 失败:', e.message);
      }
    }

    const files = rawFiles.map(function (f) {
      const u = uploaderMap[f.name] || {};
      return {
        name: f.name,
        url: f.url,
        size: f.size,
        uploaderId: u.uploaderId != null ? u.uploaderId : null,
        uploaderName: u.uploaderName || null,
      };
    });
    return { files };
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const rl = await checkRateLimit(env, 'lfup:' + user.id, 24 * 60 * 60 * 1000, 20, context);
  if (!rl.ok) return json({ error: '今日上传已达上限（20 张/天）' }, 429);

  const clErr = checkContentLength(request, 8 * 1024 * 1024);
  if (clErr) return clErr;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  let rawName = String(body.name || '').trim();
  const dataUrl = String(body.image || '');
  let licenseMeta = String(body.license_meta || '').trim(); // 接收图片授权信息

  // 规范 license_meta.author。
  //
  // 网站前端把它展示为「作者：xxx」，语义上应当是**作者**的名字。
  // 早期版本的 VS Code 插件曾传死字符串 '原创'，导致显示成「作者：原创」。
  //
  // 这里只处理"明显不是人名的占位值"，不做激进改写：
  //   - 空值                → 填上传者用户名
  //   - 协议名当成了作者    → 填上传者用户名（'原创' / 'CC0' / 'CC BY-SA 4.0' 等）
  //   - 其它值              → 原样保留（可能是管理员代传，作者另有其人）
  //
  // 只纠正 author，其余字段（license / source / note）不动。
  if (licenseMeta) {
    try {
      const meta = JSON.parse(licenseMeta);
      if (meta && typeof meta === 'object') {
        const author = String(meta.author || '').trim();
        // 协议名被误当成作者的已知取值
        const PLACEHOLDER = /^(原创|公有领域|CC0.*|CC[- ]BY.*|未知|原创作品|本站原创)$/i;
        if (!author || PLACEHOLDER.test(author)) {
          meta.author = user.username;
        }
        licenseMeta = JSON.stringify(meta);
      }
    } catch (e) {
      // 不是合法 JSON：丢弃脏数据，只保留用户名
      licenseMeta = JSON.stringify({ author: user.username });
    }
  }

  if (!rawName) return json({ error: '缺少文件名' }, 400);

  // 去除所有特殊字符，只留中英文、数字、点、下划线、连字符（防止单引号/空格引发兼容问题）
  //
  // ⚠ 字符类里**必须**有 `.` 和 `A-Z`：
  //   · 少了 `.` 会把 "photo.png" 洗成 "photo_png"，下面那条扩展名检查
  //     于是永远不通过 —— POST 对任何文件都返回 400，而 GET 正常，
  //     所以列表页看起来是好的，只有上传报"格式不支持"。
  //   · 少了 `A-Z` 会把 "Photo.PNG" 洗成 "_hoto____"。
  // 两者是同一个 bug 的两半，修一个不够。
  rawName = rawName.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5.]/g, '_').trim();

  const m = rawName.match(/\.(png|jpe?g|gif|webp|svg)$/i);
  if (!m) return json({ error: '只支持 png / jpg / gif / webp / svg' }, 400);

  const dm = dataUrl.match(
    /^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/,
  );
  if (!dm) return json({ error: '图片格式不支持' }, 400);

  const mimeType = dm[1];
  const base64 = dm[2];
  const approxBytes = Math.floor((base64.length * 3) / 4);
  if (approxBytes > MAX_BYTES) {
    return json(
      { error: '图片不能超过 5MB（当前约 ' + Math.round(approxBytes / 1024) + 'KB）' },
      400,
    );
  }

  // 智能拦截：文件头校验（Magic Number），防止木马改后缀
  if (mimeType !== 'svg+xml') {
    const isPng = base64.startsWith('iVBORw0KGgo');
    const isJpeg = base64.startsWith('/9j/');
    const isGif = base64.startsWith('R0lGOD');
    const isWebp = base64.startsWith('UklGR');

    let validHeader = false;
    if (mimeType.includes('png') && isPng) validHeader = true;
    if (mimeType.includes('jpeg') && isJpeg) validHeader = true;
    if (mimeType.includes('jpg') && isJpeg) validHeader = true;
    if (mimeType.includes('gif') && isGif) validHeader = true;
    if (mimeType.includes('webp') && isWebp) validHeader = true;

    if (!validHeader) {
      return json({ error: '文件头不合法，疑似伪装文件' }, 400);
    }
  }

  // pending 路径唯一：上传者 id + 时间戳 + 原文件名
  const pendingName = user.id + '-' + Date.now() + '-' + rawName;
  const pendingPath = 'local--files-pending/' + pendingName;

  try {
    const token = await getInstallationToken(env);

    // 正式目录已有同名文件时拒绝，避免审核通过时冲突
    const finalPath = 'local--files/' + rawName;
    const existing = await getFileMeta(token, finalPath);
    if (existing) {
      return json({ error: '该文件名已存在，请重命名后上传' }, 409);
    }

    // 触发 AI 视觉审核
    const moderation = await aiModerate(env, base64, mimeType);

    // 如果是安全的，直接上线
    if (moderation.safe) {
      await putBinaryFile(
        token,
        finalPath,
        base64,
        'Auto approved: ' + rawName + ' (by ' + user.username + ')',
      );

      await env.DB.prepare(
        'INSERT OR REPLACE INTO local_files (name, uploader_id, uploader_name, approved_at, approved_by, license_meta) VALUES (?, ?, ?, ?, ?, ?)',
      )
        .bind(rawName, user.id, user.username, Date.now(), 0, licenseMeta)
        .run();

      context.waitUntil(
        sendMessage(
          env,
          user.id,
          '您上传的图片「' + rawName + '」已通过 AI 安全检测并自动上线。',
          null,
        ),
      );
      return json({ success: true, autoApproved: true, name: rawName });
    }

    // 如果不安全，走人工审核
    await putBinaryFile(
      token,
      pendingPath,
      base64,
      'Pending review: ' + rawName + ' (by ' + user.username + ')',
    );

    const reviewers = await getActiveReviewers(env, 'image', user.id, 2);
    const reviewerIds = reviewers.map((r) => r.id);
    const reviewerNames = reviewers.map((r) => r.username);

    // 无审核员时删除已上传的 pending 文件并报错
    if (!reviewerIds.length) {
      try {
        const meta = await getFileMeta(token, pendingPath);
        if (meta) {
          await deleteFile(token, pendingPath, 'Rollback: no reviewers', meta.sha);
        }
      } catch (e) {}
      return json({ error: '暂无可用的审核员。请联系站长任命至少一位管理员。' }, 503);
    }

    await env.DB.prepare(
      'INSERT INTO file_reviews ' +
        '(pending_path, final_name, uploader_id, uploader_name, reviewer_ids, status, created_at, license_meta) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(
        pendingPath,
        rawName,
        user.id,
        user.username,
        JSON.stringify(reviewerIds),
        'pending',
        Date.now(),
        licenseMeta,
      )
      .run();

    const origin = new URL(request.url).origin;
    const reviewUrl = origin + '/review#path=' + encodeURIComponent(pendingPath);
    const msg =
      '有新的图片待审核：' +
      rawName +
      '\n' +
      '上传者：' +
      user.username +
      '\n' +
      '审核链接：' +
      reviewUrl;

    for (let i = 0; i < reviewerIds.length; i++) {
      context.waitUntil(sendMessage(env, reviewerIds[i], msg, null));
    }

    context.waitUntil(
      sendMessage(env, user.id, '您上传的图片「' + rawName + '」已提交审核，请等待。', null),
    );

    return json({
      success: true,
      pending: true,
      name: rawName,
      reviewers: reviewerNames,
      message: '已提交审核',
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
