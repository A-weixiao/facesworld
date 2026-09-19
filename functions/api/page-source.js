// ==============================================================
// functions/api/page-source.js
// GET /api/page-source?path=/xxx.html
// 返回页面源代码（纯文本）
// ==============================================================

import {
  getInstallationToken, getFileRaw
} from '../_lib/github.js';

// ⚠️ 已知局限：用正则剥离 HTML 注释会误伤字符串里的 <!-- --> 和 /* */。
//    例如 <script>var s = "<!-- x -->";</script> 里的 <!-- x --> 会被误删。
//    对"展示源代码"的用途足够，不引入 DOM 解析器换取简单性。
//    如果要精确处理，改用 DOMParser + TreeWalker 遍历注释节点。
function stripComments(text) {
  // --- HTML 注释 ---
  // 独占一行：整行删掉（含换行）
  text = text.replace(/^[ \t]*<!--[^\n]*-->[ \t]*\r?\n/gm, '');
  // 跨行：前后各一个换行 → 合并成一个
  text = text.replace(/\r?\n[ \t]*<!--[\s\S]*?-->[ \t]*\r?\n/g, '\n');
  // 残留（行内）：只删注释本体
  text = text.replace(/<!--[\s\S]*?-->/g, '');

  // --- CSS / JS 块注释 ---
  text = text.replace(/^[ \t]*\/\*[^\n]*\*\/[ \t]*\r?\n/gm, '');
  text = text.replace(/\r?\n[ \t]*\/\*[\s\S]*?\*\/[ \t]*\r?\n/g, '\n');
  text = text.replace(/\/\*[\s\S]*?\*\//g, '');

  // --- JS 行注释（行首）---
  text = text.replace(/^[ \t]*\/\/[^\n]*\r?\n/gm, '');

  // --- 清理行尾残留空白 ---
  text = text.replace(/[ \t]+\r?\n/g, '\n');

  // --- 兜底：3 个以上连续换行合并为 2 个 ---
  text = text.replace(/\n{3,}/g, '\n\n');

  return text;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  let pagePath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');

  // 只允许根目录下的 html 文件
  if (!/^[a-zA-Z0-9_\-%:\.]+\.html?$/.test(pagePath)) {
    return new Response('非法路径', {
      status: 400,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }

  try {
    const token = await getInstallationToken(env);
    let content = await getFileRaw(token, pagePath);
    if (content === null) {
      return new Response('页面不存在', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
    content = stripComments(content);
    return new Response(content, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  } catch (e) {
    return new Response('读取失败：' + e.message, {
      status: 500,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}