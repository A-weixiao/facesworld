// 审核工作台：草稿 / 图片
//
// 从 admin/review.html 拆出。覆盖"看一份草稿或图片、给出通过/拒绝"这条主路径：
//   renderStatusOnly              作者视角：只显示状态，不给操作
//   renderFull                    审核员视角：完整信息 + 操作按钮
//   decide                        提交通过/拒绝
//
// 注意：loadReport / renderReport 名字里带 Report，但它们是**举报**相关的，
// 不在这里 —— 见 report.js。这个命名是历史遗留，拆的时候按实际职责归位。

(function () {
  'use strict';

  const R = window.adminReview;
  const ctx = R.ctx;
  const esc = R.esc;
  const escapeAttr = R.escapeAttr;
  const STATUS_LABEL = R.STATUS_LABEL;
  const diffLines = R.diffLines;
  const renderDiff = R.renderDiff;
  const apiGet = R.apiGet;
  const apiPost = R.apiPost;
  const showError = R.showError;
  const showLoading = R.showLoading;
  const backLink = R.backLink;

    function renderStatusOnly(info) {
      const label = info.status ? (STATUS_LABEL[info.status] || info.status) : '未提交审核';
      let extra = '';
      if (info.status === 'rejected' && info.rejectReason) {
        extra = '<br><br>拒绝原因：' + esc(info.rejectReason);
      } else if (info.status === 'approved') {
        extra = '<br><br>已通过审核。';
      } else if (info.status === 'pending') {
        extra = '<br><br>审核中，请耐心等待。';
      }
      ctx.contentEl.innerHTML =
        '<a class="rv-back-link" href="javascript:history.back()">← 返回列表</a>' +
        '<div class="rv-notice">' +
          '<div class="rv-notice-title">' + esc(label) + '</div>' +
          extra +
        '</div>';
    }

    function renderFull(info) {
      const statusLabel = info.status ? (STATUS_LABEL[info.status] || info.status) : '无审核记录';
      const statusCls = info.status || '';
      const displayTitle = info.title || info.name || ctx.targetPath;

      let actionsHtml = '';
      if (info.canReview) {
        actionsHtml =
          '<div class="rv-actions">' +
            '<button type="button" class="rv-btn approve" id="rvApprove">通过</button>' +
            '<button type="button" class="rv-btn reject" id="rvReject">拒绝</button>' +
          '</div>';
      } else if (info.status === 'approved') {
        actionsHtml = '<div class="rv-error">已通过审核。</div>';
      } else if (info.status === 'rejected') {
        actionsHtml = '<div class="rv-error">已被拒绝。' + (info.rejectReason ? '<br>原因：' + esc(info.rejectReason) : '') + '</div>';
      } else if (info.status === 'pending') {
        actionsHtml = '<div class="rv-error">你没有权限审核。</div>';
      } else {
        actionsHtml = '<div class="rv-error">未提交审核。</div>';
      }

      // 板式草稿的两种形态：drafts/<id>.css（样式本体）与
      // drafts/theme_<id>.html（展示页）。前缀统一用下划线。
      const isThemeDraft =
        /^drafts\/[a-z0-9-]+\.css$/i.test(ctx.targetPath) ||
        /^drafts\/theme_[a-z0-9-]+\.html$/i.test(ctx.targetPath);

      let previewHtml = '';
      if (info.status === 'pending' && info.canReview) {
        if (ctx.isImage) {
          previewHtml = '<div class="rv-image-wrap"><img src="/' + escapeAttr(ctx.targetPath) + '" alt=""></div>';
        } else if (isThemeDraft) {
          const themeIdMatch = ctx.targetPath.match(/^drafts\/(?:theme_)?([a-z0-9-]+)(?:\.css|\.html?)$/i);
          const themeId = themeIdMatch ? themeIdMatch[1] : 'unknown';
          const sandboxUrl = window.fw.getDomain('sandbox');
          const showcaseUrl = sandboxUrl + '/drafts/theme_' + themeId + '.html';

          previewHtml =
            '<div class="rv-theme-warning" style="background: rgba(80, 200, 120, 0.08); border-left-color: #50c878; color: #50c878; margin-bottom: 12px;">' +
              '<strong>正在预览官方展示页。</strong>请检查所有必要组件（标题、表格、标签页、折叠块等）的样式是否已完全覆盖。' +
            '</div>' +
            '<iframe class="rv-preview-frame" src="' + escapeAttr(showcaseUrl) + '" ' +
              'sandbox="allow-scripts allow-forms allow-popups allow-modals">' +
            '</iframe>' +
            '<details style="margin-top: 12px; background: var(--bg-card); border: 1px solid var(--border-light); border-radius: 4px;">' +
              '<summary style="padding: 10px 14px; cursor: pointer; font-size: 0.88rem; color: var(--text-muted); user-select: none;">▶ 点击展开/收起源码（如预览异常时排查）</summary>' +
              '<pre class="rv-theme-source" id="rvThemeSource" style="margin: 0; border: none; border-top: 1px solid var(--border-light); max-height: 400px;">正在加载…</pre>' +
            '</details>';
        } else {
          previewHtml =
            '<iframe class="rv-preview-frame" src="/' + escapeAttr(ctx.targetPath) + '" ' +
              'sandbox="allow-scripts allow-forms allow-popups allow-modals">' +
            '</iframe>';
        }
      }

      let tagsHtml = '';
      if (info.type === 'draft' && Array.isArray(info.tags) && info.tags.length) {
        tagsHtml = '<div class="rv-tags"><span class="rv-tags-label">标签：</span>' +
          info.tags.map(function (t) { return '<span class="rv-tag">' + esc(t) + '</span>'; }).join('') +
        '</div>';
      }

      let warningsHtml = '';
      if (info.warnings && info.warnings.length > 0) {
        warningsHtml = '<div class="rv-theme-warning" style="background: rgba(224, 80, 80, 0.1); border-left-color: #e05050; color: #e05050;">' +
          '⚠ <strong>系统检测到结构性问题：</strong><br>' +
          info.warnings.map(function(w) { return '· ' + esc(w); }).join('<br>') +
          '<br><span style="font-size:0.85em;opacity:0.8;">（除非是极特殊的排版需求，否则应直接拒绝并要求作者恢复骨架）</span>' +
        '</div>';
      } else {
        if (isThemeDraft) {
          warningsHtml = '<div class="rv-stats-hint" style="border-left-color: #50c878; background: rgba(80,200,120,0.08); color: #50c878; margin-bottom: 12px;">' +
            '✅ <strong>系统已通过安全扫描：</strong>无外部链接、无新增类名、无隐藏骨架。<br>你只需审查版式美观度与视觉一致性。' +
          '</div>';
        } else if (!ctx.isImage) {
          warningsHtml = '<div class="rv-stats-hint" style="border-left-color: #50c878; background: rgba(80,200,120,0.08); color: #50c878; margin-bottom: 12px;">' +
            '✅ <strong>系统已通过结构扫描：</strong>骨架完整，且未发现明显的「‡ 授权」声明缺失。<br>你只需审查文章内容质量与世界观一致性。' +
          '</div>';
        }
      }

      let diffHtml = '';
      if (info.originalContent && info.type === 'draft') {
        diffHtml = '<details style="margin-top: 16px; background: var(--bg-card); border: 1px solid var(--border-light); border-radius: 4px;">' +
          '<summary style="padding: 10px 14px; cursor: pointer; color: var(--text-link); font-size: 0.9rem;">▶ 对比原页面（查看作者修改了什么）</summary>' +
          '<div id="rvDiffBox" style="padding: 12px; overflow-x: auto; font-family: monospace; font-size: 0.85rem; line-height: 1.5;">' +
            '<div style="color:var(--text-muted);">正在拉取新内容并计算差异…</div>' +
          '</div></details>';
      }

      ctx.contentEl.innerHTML =
        '<a class="rv-back-link" href="javascript:history.back()">← 返回列表</a>' +
        '<div class="rv-header">' +
          '<div class="rv-title">' + esc(displayTitle) + '</div>' +
          '<div class="rv-status ' + esc(statusCls) + '">' + esc(statusLabel) + '</div>' +
        '</div>' +
        warningsHtml +
        tagsHtml +
        previewHtml +
        diffHtml +
        actionsHtml;

      if (isThemeDraft) {
        (async function loadThemeSource() {
          const el = document.getElementById('rvThemeSource');
          if (!el) return;
          try {
            let cssPath = ctx.targetPath;
            // 接口自己认展示页路径，这里只把裸 CSS 路径补成展台页路径，
            // 保证作者信息能查到（它挂在展示页的草稿记录上）。
            if (/^drafts\/theme_/.test(cssPath)) {
              // 已经是展示页，原样传
            } else if (!/\.css$/i.test(cssPath)) {
              cssPath = 'drafts/theme_' + cssPath.replace(/^drafts\//, '').replace(/\.html?$/i, '') + '.html';
            }
            const r = await fetch('/api/meta/theme-edit?path=' + encodeURIComponent(cssPath), { credentials: 'same-origin' });
            const data = await r.json();
            if (r.ok && typeof data.content === 'string') el.textContent = data.content;
            else el.textContent = '加载失败：' + ((data && data.error) || '未知错误');
          } catch (e) { el.textContent = '网络错误：' + e.message; }
        })();
      }

      if (info.originalContent && info.type === 'draft') {
        fetch('/api/draft/content?path=' + encodeURIComponent(ctx.targetPath), { credentials: 'same-origin' })
          .then(r => r.json())
          .then(d => {
            if (!d.content) return;
            const diffResult = diffLines(info.originalContent, d.content);
            const box = document.getElementById('rvDiffBox');
            box.innerHTML = diffResult.map(line => {
              if (line.type === 'add') return `<div style="background: rgba(80,200,120,0.2); color: #85e0a3;">+ ${esc(line.text)}</div>`;
              if (line.type === 'del') return `<div style="background: rgba(224,80,80,0.2); color: #f08080;">- ${esc(line.text)}</div>`;
              return `<div style="color: var(--text-muted); opacity: 0.6;">  ${esc(line.text)}</div>`;
            }).join('');
          })
          .catch(e => {
            const box = document.getElementById('rvDiffBox');
            if (box) box.innerHTML = '对比加载失败: ' + e.message;
          });
      }

      const approveBtn = document.getElementById('rvApprove');
      const rejectBtn = document.getElementById('rvReject');
      if (approveBtn) approveBtn.addEventListener('click', function() { decide('approve'); });
      if (rejectBtn) rejectBtn.addEventListener('click', function() { decide('reject'); });
    }

    async function decide(decision) {
      let reason = '';
      if (decision === 'reject') {
        const quickReasons = [
          '缺授权声明：请在底部补充「‡ 引用/授权」块。',
          '骨架缺失：你破坏了页面默认骨架（如左侧栏/header），请重新从沙盒站复制一份模版。',
          '格式错误：请检查标签页、折叠块、评级卡等组件的嵌套关系是否完整。',
          '标签不规范：请遵循分类（1个）+ 角色（1个）+ 附加（多个）的标签体系。',
          '内容不完整：文章似乎没有写完，请补充完整后再提交。',
          '包含风险内容：涉及恐怖/闪烁等描写，但缺少内容警告块。',
          '自定义原因...'
        ];
        const msg = "请选择拒绝理由（输入序号 1-6，或直接输入自定义内容）：\n" +
                    "1. " + quickReasons[0] + "\n2. " + quickReasons[1] + "\n3. " + quickReasons[2] + "\n" +
                    "4. " + quickReasons[3] + "\n5. " + quickReasons[4] + "\n6. " + quickReasons[5];

        const input = await window.fw.ui.prompt(msg, {
          title: '拒绝原因',
          placeholder: '如输入 1，则自动填入第1条理由',
          defaultValue: '1'
        });

        if (input === null) return;
        const num = parseInt(input, 10);
        if (num >= 1 && num <= 6) reason = quickReasons[num - 1];
        else reason = input;
      } else {
        const ok2 = await window.fw.ui.confirm(
          ctx.isImage ? '确定通过？通过后图片进入正式目录。' : '确定通过？通过后立即发布为正式页面。',
          { type: 'warn' }
        );
        if (!ok2) return;
      }

      const allBtns = ctx.contentEl.querySelectorAll('.rv-btn');
      for (let i = 0; i < allBtns.length; i++) allBtns[i].disabled = true;

      try {
        const isDraftNow = /^drafts\//.test(ctx.targetPath);
        const payload = { type: isDraftNow ? 'draft' : 'file', path: ctx.targetPath, decision, reason };

        const resp = await fetch('/api/review/decision', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await resp.json();

        if (resp.ok && data.success) {
          await window.fw.ui.alert(decision === 'approve' ? '已通过。' : '已拒绝。', { type: 'success' });
          // 刷新当前视图。
          //
          // 这里原来是 loadInfo() —— 它定义在 app.js 的作用域里，本文件
          // 没有这个绑定，于是必抛 ReferenceError。改成走 ctx.reload
          // （app.js 注入的派发函数），重新请求 info 并重绘。
          if (typeof ctx.reload === 'function') ctx.reload();
        } else {
          await window.fw.ui.alert('操作失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
          for (let j = 0; j < allBtns.length; j++) allBtns[j].disabled = false;
        }
      } catch (e) {
        await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        for (let k = 0; k < allBtns.length; k++) allBtns[k].disabled = false;
      }
    }

  window.adminReviewDraft = {
    renderStatusOnly: renderStatusOnly,
    renderFull: renderFull,
    decide: decide,
  };
})();
