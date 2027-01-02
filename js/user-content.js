// 用户长文本渲染（从 js/core.js 抽离）
// 依赖：window.fw.esc（core.js 提供）
// 提供：window.fw.renderUserContent
//
// 责任边界：
//   长文本（评论、简介正文）   renderUserContent
//   短文本与纯展示             esc
//   HTML 属性值                escapeAttr
//   用户自写 HTML              不处理（服务端白名单已过滤）

(function M_user_content() {
  'use strict';

  const esc = (window.fw && window.fw.esc) || function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  // URL 字符集：RFC 3986 允许的 ASCII 字符与百分号编码。
  // 不包含中文、全角标点与空格。
  const USER_CONTENT_URL_RE =
    /(https?:\/\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+|\/(?:forum-images|local--files)\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+)/g;

  // 尾部标点：匹配到这些字符时剥离并还原为文本
  const TRAILING_PUNCT_RE = /[.,;:!?）】》。，；：！？]$/;

  function renderUserContent(text) {
    const src = String(text == null ? '' : text);
    let out = esc(src);

    // 保护代码段 `code`
    const codeStore = [];
    out = out.replace(/`([^`\n]+)`/g, function (m, code) {
      codeStore.push(code);
      return '\uE000C' + (codeStore.length - 1) + '\uE000';
    });

    // 被拒绝的 Markdown 存入 rawStore，避免后续裸 URL 二次处理
    const rawStore = [];

    // 图片 ![alt](url)，仅允许站内图片
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, url) {
      if (!/^\/(?:local--files|forum-images)\//.test(url)) return m;
      rawStore.push(m);
      return '\uE000R' + (rawStore.length - 1) + '\uE000';
    });

    // 链接 [text](url)
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, t, url) {
      if (!/^(https?:\/\/|\/)/.test(url)) return m;
      rawStore.push(m);
      return '\uE000R' + (rawStore.length - 1) + '\uE000';
    });

    // 加粗 **text**
    out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');

    // 斜体 *text*
    out = out.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

    // 删除线 ~~text~~
    out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

    // @提及
    out = out.replace(/@([A-Za-z0-9_\-]+)/g, '<a href="/users/$1" class="user-mention">@$1</a>');

    // 裸 URL / 站内图片路径
    USER_CONTENT_URL_RE.lastIndex = 0;
    out = out.replace(USER_CONTENT_URL_RE, function (url) {
      // 剥离尾部标点
      let trailing = '';
      let u = url;
      while (u.length > 1 && TRAILING_PUNCT_RE.test(u)) {
        trailing = u.slice(-1) + trailing;
        u = u.slice(0, -1);
      }
      // 站内图片
      if (/^\/(?:forum-images|local--files)\//.test(u)) {
        return '<img src="' + u + '" alt="" class="user-content-img" loading="lazy">' + trailing;
      }
      return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + u + '</a>' + trailing;
    });

    // 还原代码段
    out = out.replace(/\uE000C(\d+)\uE000/g, function (m, i) {
      return '<code>' + codeStore[+i] + '</code>';
    });

    // 还原被拒绝的 Markdown（原样显示）
    out = out.replace(/\uE000R(\d+)\uE000/g, function (m, i) {
      return esc(rawStore[+i]);
    });

    return out;
  }

  window.fw = window.fw || {};
  window.fw.renderUserContent = renderUserContent;
})();
