// GET  /api/page-content?path=/xxx 或 drafts/xxx.html   读取页面内容
// POST /api/page-content                                 写入页面内容
// 权限：页面作者本人 / 站长
//
// POST 两种写法：
//   { path, content }               完整覆盖整个文件
//   { path, style?, editable?, script? }  仅覆盖对应标记区段
//
// 两种写法互斥，不可同时提交。

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw, getFileMeta, putFile } from '../_lib/github.js';
import { indexPage } from '../_lib/search-index.js';
import { getPage } from '../_lib/pages.js';
import { getDraft } from '../_lib/drafts.js';
import { isValidPagePath } from '../_lib/util.js';

const MAX_CONTENT = 1024 * 1024;

const STYLE_RE = /(<!--\s*STYLE_START\s*-->)([\s\S]*?)(<!--\s*STYLE_END\s*-->)/;
const EDIT_RE = /(<!--\s*EDIT_START\s*-->)([\s\S]*?)(<!--\s*EDIT_END\s*-->)/;

// 可编辑路径。三类：
//   板式草稿：drafts/xxx.css.html 或 drafts/theme-xxx.html
//   普通草稿：drafts/xxx.html（历史数据可能含大写与下划线）
//   正式页面：根目录或任一子站前缀下的 .html
function isValidPath(p) {
  if (p.indexOf('..') !== -1) return false;
  if (/^drafts\/[a-z0-9-]+\.css\.html$/.test(p)) return true;
  if (/^drafts\/theme-[a-z0-9-]+\.html$/.test(p)) return true;
  if (/^drafts\/[a-z0-9_\-]+\.html?$/.test(p)) return true;
  return isValidPagePath(p);
}

function extractSection(content, re) {
  const m = content.match(re);
  return m ? m[2] : null;
}

function mergeSection(original, re, newInner) {
  return original.replace(re, function (_, start, _old, end) {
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

    const styleInner = extractSection(content, STYLE_RE);
    const editInner = extractSection(content, EDIT_RE);

    return json({
      path: '/' + pagePath,
      content: content,
      style: styleInner || '',
      editable: editInner !== null ? editInner : content,
      hasStyleBoundary: styleInner !== null,
      hasEditBoundary: editInner !== null,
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

  const pagePath = String(body.path || '')
    .trim()
    .replace(/^\//, '');
  if (!isValidPath(pagePath)) return json({ error: '路径不合法' }, 400);

  const editSummary =
    typeof body.editSummary === 'string' ? body.editSummary.trim().slice(0, 80) : '';

  const hasStyle = typeof body.style === 'string';
  const hasEditable = typeof body.editable === 'string';
  const hasScript = typeof body.script === 'string';
  const hasContent = typeof body.content === 'string';

  if (!hasStyle && !hasEditable && !hasScript && !hasContent) {
    return json({ error: '缺少内容' }, 400);
  }

  // content 与 style/editable/script 是互斥的两种写法。
  // 同时传入会让调用方误以为 content 也被写入，实际被丢弃。
  if (hasContent && (hasStyle || hasEditable || hasScript)) {
    return json(
      {
        error:
          'content 与 style/editable/script 不能同时提交。完整写入请只传 content；局部写入请只传 style/editable/script。',
      },
      400,
    );
  }

  // 逐个字段校验大小，而非仅校验第一个命中的字段。
  // 局部写入时可能同时传入多个字段（如 style 与 editable），
  // 仅校验首个字段会漏掉后续字段的超限。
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

    if (hasContent && !hasStyle && !hasEditable && !hasScript) {
      // 完整写入（整篇覆盖）：默认拒绝，只放行「原本就没有骨架」的文件。
      //
      // 为什么默认拒绝：页面骨架（head、侧栏、页脚）由服务端模板渲染，
      // 编辑器只负责改正文区段。接口是公开可调的，如果允许任意 content，
      // 任何人直接 POST 一次就能把页面结构整块抹掉——前端锁行挡不住这种
      // 请求。
      //
      // 唯一的例外：文件里既没有 STYLE 标记也没有 EDIT 标记，说明它不是
      // 编辑器产出的草稿（例如导入的纯 HTML 文件），此时整篇写入是唯一
      // 可行方式。
      if (body.content === '') {
        return json({ error: '内容不能为空。如需清空页面，请至少保留页面骨架。' }, 400);
      }

      const original = await getFileRaw(token, pagePath);
      if (original === null) return json({ error: '读取原文件失败' }, 500);

      const originHasStyle = STYLE_RE.test(original);
      const originHasEdit = EDIT_RE.test(original);
      const nextHasStyle = STYLE_RE.test(body.content);
      const nextHasEdit = EDIT_RE.test(body.content);

      const lostMarkers = [];
      if (originHasStyle && !nextHasStyle) lostMarkers.push('STYLE');
      if (originHasEdit && !nextHasEdit) lostMarkers.push('EDIT');

      if (lostMarkers.length) {
        return json(
          {
            error:
              '提交的内容缺少页面标记（' +
              lostMarkers.join('、') +
              '）。这些标记界定了正文范围，删掉后会把页面骨架一起覆盖。' +
              '请在编辑器中恢复标记（这些行已锁定，正常情况下改不动）。',
          },
          400,
        );
      }

      // 原文有标记 → 只接受区段写入，拒绝整篇覆盖
      if (originHasStyle || originHasEdit) {
        return json(
          {
            error:
              '该页面带骨架标记，只能通过 style / editable 区段写入，' +
              '不接受整篇覆盖。请改用编辑器保存。',
          },
          400,
        );
      }

      finalContent = body.content;
    } else {
      // 局部写入：读取原文后按标记拼接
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

      finalContent = merged;
    }

    // 提取并更新反向链接索引
    if (pagePath.endsWith('.html')) {
      const sourceFull = '/' + pagePath;
      // 简单正则：只抓取 href="/xxx" 或 href="/xxx.html" 这种站内链接
      const linkRegex = /href\s*=\s*["']\/?([a-zA-Z0-9_\-]+)(?:\.html?)?(?:[#?][^"']*)?["']/gi;
      const links = new Set();
      let match;
      while ((match = linkRegex.exec(finalContent)) !== null) {
        let target = match[1];
        if (!/\.html?$/i.test(target)) target += '.html';
        if ('/' + target !== sourceFull) links.add('/' + target);
      }

      if (links.size > 0) {
        // 先删除旧的出链，再插入新的
        const statements = [
          env.DB.prepare('DELETE FROM page_links WHERE source = ?').bind(sourceFull),
        ];
        for (const target of links) {
          statements.push(
            env.DB.prepare('INSERT OR IGNORE INTO page_links (source, target) VALUES (?, ?)').bind(
              sourceFull,
              target,
            ),
          );
        }
        await env.DB.batch(statements);
      }
    }

    const commitMessage = editSummary
      ? 'Edit ' + pagePath + ': ' + editSummary + ' (by ' + user.username + ')'
      : 'Edit ' + pagePath + ' (by ' + user.username + ')';

    await putFile(token, pagePath, finalContent, commitMessage, meta.sha);

    // 同步全文搜索索引。
    //
    // 正文存在 GitHub，搜索需要 D1 里一份去标签的副本。这里在文件写入
    // 成功之后同步——顺序很重要：索引写成功但文件写失败，会留下指向
    // 旧内容的索引；反过来只是搜索慢一拍，可以接受。
    //
    // 用 waitUntil 异步执行，不拖慢保存响应；索引失败也不影响保存。
    const dbRecord = await getPage(env, pagePath).catch(function () {
      return null;
    });
    context.waitUntil(
      indexPage(env, pagePath, (dbRecord && dbRecord.title) || pagePath, finalContent).catch(
        function (e) {
          console.warn('[page-content] 搜索索引同步失败:', e && e.message);
        },
      ),
    );

    return json({ success: true, path: '/' + pagePath });
  } catch (e) {
    if (e.name === 'ConflictError') {
      return json({ error: '页面已被他人修改，请刷新页面获取最新版本后再编辑。' }, 409);
    }
    return json({ error: e.message || String(e) }, 500);
  }
}
