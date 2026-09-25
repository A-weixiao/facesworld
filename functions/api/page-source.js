// ==============================================================
// functions/api/page-source.js
// GET /api/page-source?path=/xxx.html
// 返回页面源代码（纯文本，原样返回，不剥离任何注释）
//
//  历史上这里用正则剥过注释，但正则无法正确识别 JS 语法——
//  字符串里的 "<!-- -->" 和正则里的 /\* ... \*/ 都会被误伤。
//  用户查看源代码的诉求就是"看原文"，剥离反而增加困惑。
//  现在直接返回 GitHub 上的原始文件。
// ==============================================================

import {
  getInstallationToken, getFileRaw
} from '../_lib/github.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pagePath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');

  // 只允许根目录下的 html 文件
  if (!/^[a-zA-Z0-9_\-\.]+\.html?$/.test(pagePath) || pagePath.indexOf('..') !== -1) {
    return new Response('非法路径', {
      status: 400,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }

  try {
    const token = await getInstallationToken(env);
    const content = await getFileRaw(token, pagePath);
    if (content === null) {
      return new Response('页面不存在', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }

    return new Response(content, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        //  30 秒内重复打开同一页面的源码，走浏览器缓存，不打 GitHub API
        'Cache-Control': 'private, max-age=30'
      }
    });
  } catch (e) {
    return new Response('读取失败：' + e.message, {
      status: 500,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}