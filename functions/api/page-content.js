// ==============================================================
// functions/api/page-content.js
// GET  /api/page-content?path=/xxx.html 或 drafts/xxx.html
// POST /api/page-content
//   { path, content }               —— 直接写完整内容
//   { path, style?, editable? }     —— 局部写（服务端拼回骨架）
// 仅作者 / 站长可操作
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile
} from '../_lib/github.js';
import { getPage } from '../_lib/pages.js';

const DRAFTS_FILE = 'drafts.json';
const MAX_CONTENT = 1024 * 1024;

const STYLE_RE = /(<!--\s*STYLE_START\s*-->)([\s\S]*?)(<!--\s*STYLE_END\s*-->)/;
const EDIT_RE  = /(<!--\s*EDIT_START\s*-->)([\s\S]*?)(<!--\s*EDIT_END\s*-->)/;

function isValidPath(p) {
  return /^(drafts\/)?[a-zA-Z0-9_\-\.]+\.html?$/.test(p) && p.indexOf('..') === -1;
}

function extractSection(content, re) {
  var m = content.match(re);
  return m ? m[2] : null;
}

function mergeSection(original, re, newInner) {
  return original.replace(re, function (_, start, _old, end) {
    return start + '\n' + String(newInner).replace(/^\n+|\n+$/g, '') + '\n' + end;
  });
}

async function checkAuth(env, token, pagePath, user) {
  if (pagePath.indexOf('drafts/') === 0) {
    const raw = await getFileRaw(token, DRAFTS_FILE);
    if (!raw) return { ok: false, reason: '草稿索引不存在' };
    let drafts;
    try { drafts = JSON.parse(raw); }
    catch (e) { return { ok: false, reason: 'drafts.json 格式错误' }; }
    if (!Array.isArray(drafts)) return { ok: false, reason: 'drafts.json 格式错误' };

    const rec = drafts.find(function (d) { return d && d.path === pagePath; });
    if (!rec) return { ok: false, reason: '草稿不在索引中' };
    if (rec.authorId == null) return { ok: false, reason: '此草稿缺少 authorId' };

    const isAuthor = rec.authorId === user.id;
    const isOwner = user.is_owner === true;
    if (!isAuthor && !isOwner) {
      return { ok: false, reason: '只有草稿作者或站长可以编辑' };
    }
    return { ok: true, record: rec };
  }

  const record = await getPage(env, pagePath);
  if (!record) return { ok: false, reason: '页面不在索引中' };
  if (record.authorId == null) {
    return { ok: false, reason: '此页面缺少 authorId' };
  }
  const isAuthor = record.authorId === user.id;
  const isOwner = user.is_owner === true;
  if (!isAuthor && !isOwner) {
    return { ok: false, reason: '只有页面作者或站长可以编辑' };
  }
  return { ok: true, record };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const url = new URL(request.url);
  const pagePath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidPath(pagePath)) return json({ error: '路径不合法' }, 400);

  try {
    const token = await getInstallationToken(env);
    const auth = await checkAuth(env, token, pagePath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const content = await getFileRaw(token, pagePath);
    if (content === null) return json({ error: '文件不存在' }, 404);

    const styleInner = extractSection(content, STYLE_RE);
    const editInner  = extractSection(content, EDIT_RE);

    return json({
      path: '/' + pagePath,
      content: content,               //  完整内容（向后兼容）
      style: styleInner || '',
      editable: editInner !== null ? editInner : content,
      hasStyleBoundary: styleInner !== null,
      hasEditBoundary:  editInner !== null
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const pagePath = String(body.path || '').trim().replace(/^\//, '');
  if (!isValidPath(pagePath)) return json({ error: '路径不合法' }, 400);

  const hasStyle = typeof body.style === 'string';
  const hasEditable = typeof body.editable === 'string';
  const hasContent = typeof body.content === 'string';

  if (!hasStyle && !hasEditable && !hasContent) {
    return json({ error: '缺少内容' }, 400);
  }

  const incoming = hasStyle ? body.style
                  : hasEditable ? body.editable
                  : body.content;
  if (incoming.length > MAX_CONTENT) {
    return json({ error: '内容过大（上限 1MB）' }, 413);
  }

  try {
    const token = await getInstallationToken(env);
    const auth = await checkAuth(env, token, pagePath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const meta = await getFileMeta(token, pagePath);
    if (!meta) return json({ error: '文件不存在' }, 404);

    var finalContent;

    //  直接写完整内容（老行为）
    if (hasContent && !hasStyle && !hasEditable) {
      finalContent = body.content;
    } else {
      //  局部写：读原文 + 拼接
      const original = await getFileRaw(token, pagePath);
      if (original === null) return json({ error: '读取原文件失败' }, 500);

      var merged = original;

      if (hasStyle) {
        if (!STYLE_RE.test(merged)) {
          return json({ error: '文件缺少 STYLE_START / STYLE_END 标记' }, 400);
        }
        merged = mergeSection(merged, STYLE_RE, body.style);
      }

      if (hasEditable) {
        if (!EDIT_RE.test(merged)) {
          return json({ error: '文件缺少 EDIT_START / EDIT_END 标记' }, 400);
        }
        merged = mergeSection(merged, EDIT_RE, body.editable);
      }

      finalContent = merged;
    }

    await putFile(
      token,
      pagePath,
      finalContent,
      'Edit ' + pagePath + ' (by ' + user.username + ')',
      meta.sha
    );

    return json({ success: true, path: '/' + pagePath });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}