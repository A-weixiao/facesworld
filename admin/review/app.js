// 审核工作台：入口
//
// 从 admin/review.html 的 1110 行内联脚本拆出来后的主入口。
//
// 职责只剩三件：
//   1. 解析 location（query 的 type + hash 里的目标标识）
//   2. 把结果填进 ctx
//   3. 按目标类型派发给对应模块
//
// 具体怎么渲染、怎么提交，都在各功能模块里。这样这个文件不会随着
// 功能增加而膨胀 —— 加一种审核类型只需加一个模块和一行 dispatch。

(function () {
  'use strict';

  const R = window.adminReview;
  const ctx = R.ctx;

  // 页面骨架缺失时直接返回，不再执行任何会写 DOM 的逻辑。
  // ctx.contentEl 是整个工作台唯一的挂载点，找不到它的话后续所有
  // 渲染都会抛 TypeError。
  if (!document.getElementById('rvContent')) {
    return;
  }

  // ============================================================
  // DOM 与标题
  // ============================================================

  ctx.contentEl = document.getElementById('rvContent');
  ctx.titleEl = document.getElementById('reviewPageTitle');

  const urlParams = new URLSearchParams(location.search);
  ctx.reviewType = urlParams.get('type') || '';

  const TITLE_MAP = {
    draft: '草稿审核工作台',
    image: '图片审核工作台',
    tag: '标签审核工作台',
    download: '资源审核工作台',
  };

  if (TITLE_MAP[ctx.reviewType]) {
    const title = TITLE_MAP[ctx.reviewType];
    // 判空：review.html 曾经没有这个 id 的 h1，于是任何带 ?type= 的入口
    // （侧栏四个链接都带）在这里抛 TypeError，整页停在"正在加载…"。
    // 现在 HTML 补上了 id，但这里也不能再裸写，免得下次改 HTML 时重演。
    if (ctx.titleEl) ctx.titleEl.textContent = title;
    document.title = title + ' · 职员站';
  }

  // ============================================================
  // 解析 hash
  // ============================================================
  //
  // 目标的四种形态：
  //   #path=…      单条内容（草稿 / 图片 / 正式页面）
  //   #report=…    一条举报
  //   #tag=…       一条标签审核
  //   #download=…  一条资源审核
  //   #stats / #logs / #errors   三种只读视图

  const hash = location.hash || '';

  /** 安全解码：hash 里的值可能含百分号，解码失败就用原样。 */
  function decode(raw) {
    if (!raw) return '';
    try {
      return decodeURIComponent(raw);
    } catch (e) {
      return raw;
    }
  }

  const mPath = hash.match(/^#path=(.+)$/);
  const mReport = hash.match(/^#report=(.+)$/);
  const mTag = hash.match(/^#tag=(.+)$/);
  const mDownload = hash.match(/^#download=(.+)$/);

  if (hash === '#stats') {
    ctx.statsMode = true;
  } else if (hash === '#logs') {
    ctx.logsMode = true;
  } else if (hash === '#errors') {
    ctx.errorsMode = true;
  } else if (mPath) {
    ctx.targetPath = decode(mPath[1]);
  } else if (mReport) {
    ctx.reportId = decode(mReport[1]);
  } else if (mTag) {
    ctx.tagReviewId = decode(mTag[1]);
  } else if (mDownload) {
    ctx.downloadId = decode(mDownload[1]);
  }

  ctx.targetPath = ctx.targetPath.trim().replace(/^\//, '');
  ctx.reportId = ctx.reportId.trim();
  ctx.tagReviewId = ctx.tagReviewId.trim();
  ctx.downloadId = ctx.downloadId.trim();

  // ============================================================
  // 派发
  // ============================================================

  /**
   * 按当前 ctx 决定渲染什么。
   *
   * 顺序刻意与原来的 loadInfo 一致：只读视图 → 举报 → 标签 → 资源 →
   * 具体内容 → 列表。改顺序会改变"同时带多个 hash 时哪个优先"的行为。
   */
  function dispatch() {
    if (ctx.statsMode) {
      return window.adminReviewStats.loadStats();
    }
    if (ctx.logsMode) {
      return window.adminReviewStats.loadLogs();
    }
    if (ctx.errorsMode) {
      return window.adminReviewStats.loadErrors();
    }
    if (ctx.reportId) {
      return window.adminReviewReport.loadReport();
    }
    if (ctx.tagReviewId) {
      return window.adminReviewTag.loadTagReview();
    }
    if (ctx.downloadId) {
      return window.adminReviewDownload.loadDownload();
    }

    if (!ctx.targetPath) {
      return window.adminReviewList.showList();
    }

    return loadContentInfo();
  }

  /**
   * 加载"某一条内容"（草稿 / 图片 / 正式页面）的审核详情。
   *
   * 这一段留在入口而不是搬进 draft.js，因为它做的是**分流**：
   * 先问服务端这条路径是什么类型、当前用户能不能审，再决定走
   * renderFull（审核员）还是 renderStatusOnly（作者本人）。
   * 分流的依据是服务端返回，不是客户端猜。
   */
  function loadContentInfo() {
    const isDraft = /^drafts\/(?:theme_)?[a-z0-9_-]+(?:\.css)?\.html?$/i.test(ctx.targetPath);
    ctx.isImage = /^local--files-pending\/[^/]+$/.test(ctx.targetPath);

    const infoUrl =
      '/api/review/info?type=' +
      (isDraft ? 'draft' : 'file') +
      '&path=' +
      encodeURIComponent(ctx.targetPath);

    R.showLoading();

    return R.apiGet(infoUrl)
      .then(function (res) {
        if (!res.ok) {
          R.showError((res.data && res.data.error) || '加载失败');
          return;
        }

        const info = res.data;

        if (info.forbidden) {
          if (ctx.contentEl) {
            ctx.contentEl.innerHTML =
              '<div class="rv-notice"><div class="rv-notice-title">无权限</div>' +
              '你没有权限查看此内容的审核详情。<br>只有指定的审核员和站长可以看到内容。</div>';
          }
          return;
        }

        // 作者本人（或无权审核的人）：只给状态，不给操作
        if (!info.canReview && info.title === undefined && info.name === undefined) {
          window.adminReviewDraft.renderStatusOnly(info);
          return;
        }
        if (!info.canReview && !info.title && info.name) {
          window.adminReviewDraft.renderStatusOnly(info);
          return;
        }

        window.adminReviewDraft.renderFull(info);
      })
      .catch(function (e) {
        R.showError('网络错误：' + e.message);
      });
  }

  /** 供各模块在提交动作完成后刷新当前视图。 */
  ctx.reload = dispatch;

  // ============================================================
  // 启动
  // ============================================================

  // 首次渲染。首屏闸门：等首次加载的内容渲染完再显示，避免「正在加载…」闪一下。
  if (typeof window.fw.bootTask === 'function') {
    window.fw.bootTask(dispatch());
  } else {
    dispatch();
  }

  // hash 变化（点站内的审核链接）时重新派发，不整页刷新
  window.addEventListener('hashchange', function () {
    location.reload();
  });
})();
