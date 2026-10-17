// GET  /api/page-content?path=/xxx 或 drafts/xxx.html
// POST /api/page-content
// { path, content }               —— 写完整内容
// { path, style?, editable? }     —— 局部写（服务端拼回骨架）
// 仅作者 / 站长可操作

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile
} from '../_lib/github.js';
import { getPage } from '../_lib/pages.js';
import { getDraft } from '../_lib/drafts.js';

const MAX_CONTENT = 1024 * 1024;

const STYLE_RE  = /(<!--\s*STYLE_START\s*-->)([\s\S]*?)(<!--\s*STYLE_END\s*-->)/;
const EDIT_RE   = /(<!--\s*EDIT_START\s*-->)([\s\S]*?)(<!--\s*EDIT_END\s*-->)/;
const SCRIPT_RE = /(<!--\s*SCRIPT_START\s*-->)([\s\S]*?)(<!--\s*SCRIPT_END\s*-->)/;

function isValidPath(p) {
  if (p.indexOf('..') !== -1) return false;
  // 板式草稿：drafts/xxx.css.html 或 drafts/theme-xxx.html
  if (/^drafts\/[a-z0-9-]+\.css\.html$/.test(p)) return true;
  if (/^drafts\/theme-[a-z0-9-]+\.html$/.test(p)) return true;
  // 普通页面/草稿（允许 sandbox/ 前缀）
  return /^(drafts\/|sandbox\/)?[a-zA-Z0-9_\-\.]+\.html?$/.test(p);
}

function extractSection(content, re) {
  const m = content.match(re);
  return m ? m[2] : null;
}

function mergeSection(original, re, newInner) {
  return original.replace(re, function(_, start, _old, end) {
    return start + '\n' + String(newInner).replace(/^\n+|\n+$/g, '') + '\n' + end;
  });
}

async function checkAuth(env, pagePath, user) {
  if (pagePath.indexOf('drafts/') === 0) {
    // 板式展示页由系统生成，禁止任何人编辑
    if (/^drafts\/theme-[a-z0-9-]+\.html$/.test(pagePath)) {
      return { ok: false, reason: '板式展示页不可编辑' };
    }

    const rec = await getDraft(env, pagePath);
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
  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const url = new URL(request.url);
  const pagePath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidPath(pagePath)) return json({ error: '路径不合法' }, 400);

  try {
    const token = await getInstallationToken(env);
    const auth = await checkAuth(env, pagePath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const content = await getFileRaw(token, pagePath);
    if (content === null) return json({ error: '文件不存在' }, 404);

    const styleInner  = extractSection(content, STYLE_RE);
    const editInner   = extractSection(content, EDIT_RE);
    const scriptInner = extractSection(content, SCRIPT_RE);

    return json({
      path: '/' + pagePath,
      content: content,               // 完整内容（向后兼容）
      style: styleInner || '',
      editable: editInner !== null ? editInner : content,
      script: scriptInner || '',
      hasStyleBoundary:  styleInner !== null,
      hasEditBoundary:   editInner !== null,
      hasScriptBoundary: scriptInner !== null
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const pagePath = String(body.path || '').trim().replace(/^\//, '');
  if (!isValidPath(pagePath)) return json({ error: '路径不合法' }, 400);

  // 编辑摘要（可选）：会拼进 GitHub commit message
  // 用于历史面板显示"这次改了什么"
  const editSummary = typeof body.editSummary === 'string'
    ? body.editSummary.trim().slice(0, 80)
    : '';

  const hasStyle    = typeof body.style === 'string';
  const hasEditable = typeof body.editable === 'string';
  const hasScript   = typeof body.script === 'string';
  const hasContent  = typeof body.content === 'string';

  if (!hasStyle && !hasEditable && !hasScript && !hasContent) {
    return json({ error: '缺少内容' }, 400);
  }

  // 防御：content 与 style/editable/script 是互斥的两种写法。
  //   content   → 完整覆盖整个文件
  //   style 等  → 只覆盖对应标记区段，其余保留
  // 同时传会让调用方误以为 content 也被写入，实际被丢弃。
  if (hasContent && (hasStyle || hasEditable || hasScript)) {
    return json({
      error: 'content 与 style/editable/script 不能同时提交。完整写入请只传 content；局部写入请只传 style/editable/script。'
    }, 400);
  }

  // 检查所有传入字段的大小，而不只是第一个非空字段。
  // 原实现只校验 incoming（第一个命中的字段），局部写时如果有多个
  // 字段（比如 style + editable），第二个字段超限不会被拦截。
  const FIELD_NAMES = ['style', 'editable', 'script', 'content'];
  for (let i = 0; i < FIELD_NAMES.length; i++) {
    const name = FIELD_NAMES[i];
    const val = body[name];
    if (typeof val === 'string' && val.length > MAX_CONTENT) {
      return json({ error: name + ' 内容过大（上限 1MB）' }, 413);
    }
  }

  try {
    const token = await getInstallationToken(env);
    const auth = await checkAuth(env, pagePath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const meta = await getFileMeta(token, pagePath);
    if (!meta) return json({ error: '文件不存在' }, 404);

    let finalContent;

    // 完整内容直接写
    if (hasContent && !hasStyle && !hasEditable && !hasScript) {
      // 防御：拒绝空内容。完整写入是"覆盖整个文件"，
      // 传空字符串会把页面清空，且 GitHub commit 后前端无感。
      // 如果确实要清空页面，应该在编辑器里至少保留骨架。
      if (body.content === '') {
        return json({ error: '内容不能为空。如需清空页面，请至少保留页面骨架。' }, 400);
      }
      finalContent = body.content;
    } else {
      // 局部写：读原文 + 拼接
      const original = await getFileRaw(token, pagePath);
      if (original === null) return json({ error: '读取原文件失败' }, 500);

      let merged = original;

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

      if (hasScript) {
        if (!SCRIPT_RE.test(merged)) {
          return json({ error: '文件缺少 SCRIPT_START / SCRIPT_END 标记' }, 400);
        }
        merged = mergeSection(merged, SCRIPT_RE, body.script);
      }

      finalContent = merged;
    }

    const commitMessage = editSummary
      ? 'Edit ' + pagePath + ': ' + editSummary + ' (by ' + user.username + ')'
      : 'Edit ' + pagePath + ' (by ' + user.username + ')';

    await putFile(
      token,
      pagePath,
      finalContent,
      commitMessage,
      meta.sha
    );

    return json({ success: true, path: '/' + pagePath });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}