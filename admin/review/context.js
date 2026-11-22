// 审核工作台：共享上下文
//
// 这个文件从 admin/review.html 里 1110 行的内联脚本拆出来。
//
// ── 为什么拆 ─────────────────────────────────────────────────
//
// 原来是一个 1637 行的 HTML：480 行内联 CSS + 1110 行内联 JS，25 个函数
// 共享十几个模块级变量。问题是：
//   · 改任何一处都要在 68KB 的文件里找
//   · 无法单独验证（没有模块边界，全靠全局作用域）
//   · 不能复用站点已有的 fw.* 公共层（它连 boot.js 都加载了，却没用上）
//
// 现在按功能域拆成几个文件，共享一个 ctx 对象。ctx 的字段就是原来那些
// 模块级变量 —— 拆分不改变行为，只改变"东西放在哪"。
//
// ── 模块划分 ─────────────────────────────────────────────────
//
//   context.js    本文件：共享状态 + 工具函数（时间、转义、差分）
//   draft.js      草稿 / 图片审核（loadReport / renderReport / decide）
//   tag.js        标签审核
//   download.js   资源审核
//   report.js     举报处理
//   stats.js      统计 / 日志 / 错误列表三种只读视图
//   ban.js        封禁弹窗
//   app.js        入口：解析 hash、组装 ctx、派发

(function () {
  'use strict';

  const esc = window.fw.esc;
  // 属性值转义。语义与 esc 相同（都转义 & < > " '），是站点的历史别名。
  // 拆分前的内联脚本用的是这个名额，模块里也保持同名，避免改动调用点。
  const escapeAttr = window.fw.escapeAttr;

  /**
   * 共享上下文。
   *
   * 字段分三类：
   *   1. 页面已解析出的目标标识（targetPath / reportId / tagReviewId /
   *      downloadId）—— 决定要看哪个条目
   *   2. 视图模式（statsMode / logsMode / errorsMode）—— 决定渲染哪种只读视图
   *   3. 渲染所需的 DOM 句柄与状态（contentEl / isImage / reviewType）
   *
   * 各功能模块通过 ctx 读写这些字段，而不是各自去解析 location。
   */
  const ctx = {
    // 目标标识
    targetPath: '',
    reportId: '',
    tagReviewId: '',
    downloadId: '',

    // 视图模式
    statsMode: false,
    logsMode: false,
    errorsMode: false,

    // 渲染状态
    reviewType: '',
    isImage: false,
    contentEl: null,
    titleEl: null,

    // 由 app.js 注入：重新加载当前视图
    reload: null,
  };

  // ============================================================
  // 状态标签
  // ============================================================

  const STATUS_LABEL = {
    pending: '待审核',
    approved: '已通过',
    rejected: '已拒绝',
    deleted: '已删除',
    ignored: '已忽略',
  };

  // ============================================================
  // 工具函数
  // ============================================================

  /**
   * 行级差分。返回 [{ type: 'same'|'add'|'del', text }]。
   *
   * 用最朴素的 LCS。审核界面里的文本通常几百行，O(n²) 完全够用；
   * 引入 diff 库不划算，而它正是"审核员最需要的东西"—— 不看差分
   * 就等于让他重读全文。
   */
  function diffLines(oldStr, newStr) {
    const a = String(oldStr == null ? '' : oldStr).split('\n');
    const b = String(newStr == null ? '' : newStr).split('\n');

    const n = a.length;
    const m = b.length;

    // 超长文本退化为"整段替换"，避免 LCS 把内存吃光
    if (n * m > 4000000) {
      const out = [];
      for (const line of a) out.push({ type: 'del', text: line });
      for (const line of b) out.push({ type: 'add', text: line });
      return out;
    }

    const dp = [];
    for (let i = 0; i <= n; i++) dp.push(new Array(m + 1).fill(0));

    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }

    const out = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        out.push({ type: 'same', text: a[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        out.push({ type: 'del', text: a[i] });
        i++;
      } else {
        out.push({ type: 'add', text: b[j] });
        j++;
      }
    }
    while (i < n) out.push({ type: 'del', text: a[i++] });
    while (j < m) out.push({ type: 'add', text: b[j++] });

    return out;
  }

  /** 把差分渲染成带类名的 HTML。 */
  function renderDiff(oldStr, newStr) {
    const rows = diffLines(oldStr, newStr);
    const html = [];
    for (const r of rows) {
      const cls = r.type === 'add' ? 'rv-d-add' : r.type === 'del' ? 'rv-d-del' : 'rv-d-same';
      const mark = r.type === 'add' ? '+' : r.type === 'del' ? '-' : ' ';
      html.push('<div class="' + cls + '">' + esc(mark + ' ' + r.text) + '</div>');
    }
    return html.join('');
  }

  /** 相对时间：给日志与举报列表用。 */
  function relativeTime(ts) {
    const n = Number(ts);
    if (!n) return '';
    const diff = Date.now() - n;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
    if (diff < 2592000000) return Math.floor(diff / 86400000) + ' 天前';
    try {
      return new Date(n).toLocaleDateString('zh-CN');
    } catch (e) {
      return '';
    }
  }

  /** 统一的错误渲染。 */
  function showError(message) {
    if (!ctx.contentEl) return;
    ctx.contentEl.innerHTML = '<div class="rv-error">' + esc(message || '加载失败') + '</div>';
  }

  /** 统一的加载中渲染。 */
  function showLoading() {
    if (!ctx.contentEl) return;
    ctx.contentEl.innerHTML = '<div class="rv-error">正在加载…</div>';
  }

  /** 统一的"返回列表"链接。 */
  function backLink() {
    return '<a class="rv-back-link" href="javascript:history.back()">← 返回列表</a>';
  }

  /**
   * 带凭据的 fetch + 统一错误处理。
   *
   * 原来每个 loadXxx 都写一遍
   *   fetch(url, {credentials:'same-origin'}).then(r => r.json().then(...))
   * 八次重复。抽到一个地方，错误语义才一致。
   */
  async function apiGet(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    return { ok: res.ok, status: res.status, data: data };
  }

  /** POST JSON，用于各种 decide 动作。 */
  async function apiPost(url, payload) {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    return { ok: res.ok, status: res.status, data: data };
  }

  window.adminReview = {
    ctx: ctx,
    STATUS_LABEL: STATUS_LABEL,
    esc: esc,
    escapeAttr: escapeAttr,
    diffLines: diffLines,
    renderDiff: renderDiff,
    relativeTime: relativeTime,
    showError: showError,
    showLoading: showLoading,
    backLink: backLink,
    apiGet: apiGet,
    apiPost: apiPost,
  };
})();
