// GET  /api/draft/content?path=drafts/xxx   读取草稿原文
// POST /api/draft/content                   保存草稿
// 权限：草稿作者本人 / 站长
//
// POST 两种写法（互斥，不可同时提交）：
//   { path, content }                完整覆盖整个文件（桌面应用 / VS Code 用）
//   { path, style?, editable?, script? }  仅覆盖对应标记区段
//
// 区段写入是浏览器内编辑器的首选：页面骨架（head、侧栏、页脚）根本不经手
// 客户端，由服务端按标记就地替换。直接 POST 整篇 content 抹不掉骨架结构，
// 前端也不需要"锁行"这种只能在自家 UI 里生效的防护。
//
// 样式与正文区段各自需要对应的一对 HTML 注释标记：
//   STYLE_START / STYLE_END      样式区
//   EDIT_START  / EDIT_END       正文区
// 作者脚本已禁用；非空 script 字段会返回 400。
//
// 数据源为 D1；草稿 HTML 文件仍存储于 GitHub。

import { getUserFromRequest } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, getFileRaw, getFileMeta, putFile } from '../../_lib/github.js';
import { getDraft } from '../../_lib/drafts.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';
import {
  hasStyleElementEscape,
  sanitizeAuthorHtml,
} from '../../_lib/content-safety.js';

const MAX_CONTENT = 500 * 1024;

const STYLE_RE = /(<!--\s*STYLE_START\s*-->)([\s\S]*?)(<!--\s*STYLE_END\s*-->)/;
const EDIT_RE = /(<!--\s*EDIT_START\s*-->)([\s\S]*?)(<!--\s*EDIT_END\s*-->)/;
const SCRIPT_RE = /(<!--\s*SCRIPT_START\s*-->)([\s\S]*?)(<!--\s*SCRIPT_END\s*-->)/;

// 与 _lib/util.js 的 DRAFT_PATH_RE 保持一致，只在这里多认大小写（历史
// 数据里有大写文件名）。板式样式是 drafts/xxx.css，其余是 .html。
function isValidDraftPath(p) {
  return /^drafts\/(?:theme_)?[a-z0-9_\-]+(?:\.css|\.html)$/i.test(p);
}

// STYLE 区段落在 <head> 里，浏览器只认 <style> 元素里的 CSS ——
// 裸写规则在 head 里是纯文本，等于没写。而骨架里的这对标记只圈出一段
// 空白，没有包 <style>（历史上这段从没被写过）。
//
// 所以样式区段的内容一律由服务端包进 <style>：
//   - 作者在编辑器里只写纯 CSS，不用记得加标签，也不会忘
//   - 从旧文件读出来的内容如果已被 <style> 包着，先剥掉再包，
//     重复保存不会套娃
//   - 区内 <style>...</style> 中间的部分原样保留，不会二次转义
const STYLE_OPEN_RE = /^\s*<style\b[^>]*>/i;
const STYLE_CLOSE_RE = /<\/style>\s*$/i;

function wrapStyleSection(css) {
  let inner = String(css == null ? '' : css).trim();
  inner = inner.replace(STYLE_OPEN_RE, '').replace(STYLE_CLOSE_RE, '').trim();
  if (!inner) return '';
  return '<style>\n' + inner + '\n</style>';
}

function unwrapStyleSection(styleInner) {
  if (styleInner == null) return '';
  return String(styleInner).replace(STYLE_OPEN_RE, '').replace(STYLE_CLOSE_RE, '').trim();
}

function extractSection(content, re) {
  const m = content.match(re);
  return m ? m[2] : null;
}

// 只替换标记之间的内容，标记本身与两侧保留。
// 缩进按标记行的原有缩进补回，避免每次保存都吃掉一层空格。
function mergeSection(original, re, newInner) {
  return original.replace(re, function (_, start, _old, end) {
    return start + '\n' + String(newInner).replace(/^\n+|\n+$/g, '') + '\n' + end;
  });
}

// 区段内容不能夹带能提前闭合文档结构的序列。
//
// STYLE 区段落在 <head> 里，正文区段落在 <div class="region-content"> 里。
// 只要用户在区段里写一句 </head><body onload=...>，浏览器就把后面的骨架
// 当成新结构解析——标记拼接本身是对的，但产物已经不是原来的页面了。
// 服务端拼接保护的是"区段之外不被改写"，这一层补的是"区段之内不能改写结构"。
//
// 只拦能改变文档骨架的标签；</style>、</div> 这类区块内部的闭合是正常写法，
// 不在此列。
const STRUCTURE_ESCAPE_RE = /<\s*\/?\s*(?:html|head|body)\b|<!doctype/i;

// CSS 注释与 HTML 注释里的标签逃不出文档：`/* 调一下 body 间距 */` 是
// 极常见的写法，若被判成逃逸，作者会得到一条看不懂的报错。所以先剥注释
// 再判。这里只为减少误报，剥得不完美也不影响安全 —— 真能闭合骨架的标签
// 一定在注释之外，剥不掉的那些照样会被下面这条规则拦下。
const COMMENT_RE = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g;

function hasStructureEscape(text) {
  const bare = String(text == null ? '' : text).replace(COMMENT_RE, '');
  return STRUCTURE_ESCAPE_RE.test(bare);
}

async function checkDraftAuth(env, draftPath, user) {
  // 板式展示页由系统生成，禁止任何人编辑。
  //
  // 板式的可编辑部分是 drafts/xxx.css，走 api/meta/theme-edit.js；
  // 这条只挡展示页这份 HTML 本身。
  if (/^drafts\/theme_[a-z0-9-]+\.html$/.test(draftPath)) {
    return { ok: false, reason: '板式展示页不可编辑' };
  }

  const rec = await getDraft(env, draftPath);

  // 不在索引中时仅站长可编辑
  if (!rec) {
    if (user.is_owner) return { ok: true, record: null };
    return { ok: false, reason: '该草稿不在索引中，仅站长可编辑' };
  }

  if (rec.authorId == null) {
    return { ok: false, reason: '此草稿缺少 authorId' };
  }
  if (rec.authorId !== user.id && !user.is_owner) {
    return { ok: false, reason: '只能编辑自己的草稿' };
  }
  return { ok: true, record: rec };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const url = new URL(request.url);
  const draftPath = (url.searchParams.get('path') || '').trim();
  if (!isValidDraftPath(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const auth = await checkDraftAuth(env, draftPath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const token = await getInstallationToken(env);
    const content = await getFileRaw(token, draftPath);
    if (content === null) return json({ error: '草稿文件不存在' }, 404);

    // 同时把三个区段拆好返回。
    //
    // 浏览器内编辑器只认区段，让它自己在客户端跑正则拆骨架，等于把
    // "哪些内容是安全的" 这件判断交给客户端做——两边正则一旦漂移，
    // 前端就会拿着错位的 buffer 去保存。这里统一由服务端拆，客户端只填框。
    //
    // content 保持原样返回：桌面应用与 VS Code 插件读的是整份文件。
    const styleInner = extractSection(content, STYLE_RE);
    const editInner = extractSection(content, EDIT_RE);
    const scriptInner = extractSection(content, SCRIPT_RE);

    return json({
      path: draftPath,
      content: content,
      title: (auth.record && auth.record.title) || null,
      // 样式区段对外给纯 CSS：<style> 是服务端加的包装，编辑器里不该看到它
      // （否则作者会以为要自己写标签，也可能手滑删掉导致样式整段失效）。
      style: unwrapStyleSection(styleInner),
      editable: editInner !== null ? editInner : '',
      script: scriptInner || '',
      hasStyleBoundary: styleInner !== null,
      hasEditBoundary: editInner !== null,
      hasScriptBoundary: scriptInner !== null,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  // 保存草稿的限流。每次保存都是一次 GitHub 提交，编辑器自动保存
  // 撞上脚本会把仓库历史刷成噪音。阈值放宽到 60 次/分钟，正常手写
  // 远到不了，脚本会立刻被拦。
  const rl = await checkRateLimit(env, 'draft-save:' + user.id, 60 * 1000, 60, context);
  if (!rl.ok) {
    return json({ error: '保存过于频繁，请稍后再试' }, 429);
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const draftPath = String(body.path || '').trim();

  if (!isValidDraftPath(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  const hasStyle = typeof body.style === 'string';
  const hasEditable = typeof body.editable === 'string';
  const hasScript = typeof body.script === 'string';
  const hasContent = typeof body.content === 'string';

  if (hasScript && body.script.trim()) {
    return json({ error: '创作者自定义 JavaScript 已禁用' }, 400);
  }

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
  const FIELD_NAMES = ['style', 'editable', 'script', 'content'];
  for (let i = 0; i < FIELD_NAMES.length; i++) {
    const name = FIELD_NAMES[i];
    const val = body[name];
    if (typeof val === 'string' && val.length > MAX_CONTENT) {
      return json({ error: name + ' 内容过大（上限 500 KB）' }, 413);
    }
  }

  try {
    const auth = await checkDraftAuth(env, draftPath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    // 先确认文件真的存在，再动审核记录。
    //
    // 原先这里弄反了：先删 draft_reviews 的 pending 行，再 getFileMeta 验证
    // 文件存在。文件已经被删/被移走时（站长手删、并发发布、cleanup 误删），
    // 作者收到「草稿文件不存在」，但**审核记录已经没了** —— 审核员队列里
    // 那条静默消失，作者重新上传后得再提交一次才能回到队列。
    //
    // 顺序改成"能写才撤审"，语义也更直白。
    const token = await getInstallationToken(env);
    const meta = await getFileMeta(token, draftPath);
    if (!meta) return json({ error: '草稿文件不存在' }, 404);

    // 组装最终要写入的内容。
    //
    // 完整覆盖（只传 content）保持原样：桌面应用与 VS Code 插件按整份文件
    // 读写，它们的缓冲区里本来就带着骨架，直接写回是正确的。
    //
    // 区段写入则必须读原文再就地替换：客户端只送来一段 CSS 或正文，
    // 骨架留在服务端，所以客户端无论怎么改都动不到 head / 侧栏 / 页脚。
    let finalContent = hasContent ? String(body.content) : null;

    if (!hasContent) {
      const original = await getFileRaw(token, draftPath);
      if (original === null) return json({ error: '读取原文件失败' }, 500);

      // 先拦住会改写文档结构的区段内容，再做拼接。
      // 报 400 且不写文件：宁可让作者删掉那一行，也不要产出骨架被撕开的草稿。
      const SECTIONS = [
        { name: 'style', label: '样式区段', value: body.style, on: hasStyle },
        { name: 'editable', label: '正文区段', value: body.editable, on: hasEditable },
        { name: 'script', label: '脚本区段', value: body.script, on: hasScript },
      ];
      for (let i = 0; i < SECTIONS.length; i++) {
        const s = SECTIONS[i];
        if (!s.on) continue;
        if (s.name === 'style' && hasStyleElementEscape(s.value)) {
          return json({ error: '样式区段不能包含额外的 </style> 标签' }, 400);
        }
        if (hasStructureEscape(s.value)) {
          return json(
            {
              error:
                s.label +
                '里不能出现 html / head / body 标签，它会提前闭合页面骨架。请只写这一段该有的内容。',
            },
            400,
          );
        }
      }

      let merged = original;

      if (hasStyle) {
        if (!STYLE_RE.test(merged)) {
          return json({ error: '文件缺少 STYLE_START / STYLE_END 标记' }, 400);
        }
        // 客户端只送纯 CSS，<style> 由服务端包（见 wrapStyleSection）
        merged = mergeSection(merged, STYLE_RE, wrapStyleSection(body.style));
      }

      if (hasEditable) {
        if (!EDIT_RE.test(merged)) {
          return json({ error: '文件缺少 EDIT_START / EDIT_END 标记' }, 400);
        }
        merged = mergeSection(merged, EDIT_RE, sanitizeAuthorHtml(body.editable));
      }

      if (hasScript) {
        if (!SCRIPT_RE.test(merged)) {
          return json({ error: '文件缺少 SCRIPT_START / SCRIPT_END 标记' }, 400);
        }
        merged = mergeSection(merged, SCRIPT_RE, body.script);
      }

      finalContent = merged;
    }

    finalContent = sanitizeAuthorHtml(finalContent);

    // 草稿处于审核中时自动撤回审核，允许作者继续修改。
    // 撤回后审核员点击"通过"时将找不到记录而返回 404，不会误发布。
    let withdrawn = false;
    try {
      const pending = await env.DB.prepare(
        "SELECT id FROM draft_reviews WHERE draft_path = ? AND status = 'pending'",
      )
        .bind(draftPath)
        .first();
      if (pending) {
        await env.DB.prepare(
          "DELETE FROM draft_reviews WHERE draft_path = ? AND status = 'pending'",
        )
          .bind(draftPath)
          .run();
        withdrawn = true;
      }
    } catch (e) {
      console.warn('[draft-content] 撤回审核失败:', e.message);
    }

    await putFile(
      token,
      draftPath,
      finalContent,
      'Edit draft: ' +
        draftPath +
        ' (by ' +
        user.username +
        ')' +
        (withdrawn ? ' [review withdrawn]' : ''),
      meta.sha,
    );

    return json({
      success: true,
      path: draftPath,
      withdrawnReview: withdrawn,
    });
  } catch (e) {
    // 乐观锁冲突要给 409，不能报 500。
    //
    // putFile 带 meta.sha 做条件更新，两个标签页同时编辑时后保存的一方会拿到
    // ConflictError。原先这里统一 500 + safeErrorText，而 ConflictError 的
    // message 是中文（「文件已被他人修改：drafts/x.html」），safeErrorText
    // 对中文原样透传 —— 用户看到的是 500，无法分辨"我撞车了"还是"服务器坏了"，
    // 前端也没有对应分支。page/content.js 早就把这条映射成 409，这里跟上。
    if (e && e.name === 'ConflictError') {
      return json({ error: '草稿已被他人修改，请刷新页面获取最新版本后再编辑。' }, 409);
    }
    return json({ error: safeErrorText(e) }, 500);
  }
}
