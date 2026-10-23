// 沙盒站：草稿列表页
// 职责：只处理"草稿列表 + 搜索 + 提交审核"
// 主页的新建表单在 js/sandbox-home.js
//
// 只应在 sandbox/search.html 里加载

(function() {
  'use strict';

  const listEl = document.getElementById('sbList');
  if (!listEl) return;   // 防止误引到其他页面

  const fw = window.fw || {};
  const esc = fw.esc;
  const statsEl     = document.getElementById('sbStats');
  const searchInput = document.getElementById('sbSearch');
  const targetSelect = document.getElementById('sbTarget');
  const targetRow    = document.getElementById('sbTargetRow');

  function initTargetSelect() {
    if (!targetSelect || !targetRow) return;
    const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
    if (cu && cu.is_owner) {
      targetRow.hidden = false;
    }
  }
  if (window.fw.rolesReady) {
    window.fw.rolesReady.then(initTargetSelect);
  }
  window.addEventListener('authchange', initTargetSelect);

  const STATUS_LABEL = {
    pending:  '待审',
    revision: '修改中',
    ready:    '可上线'
  };

  function api(path, opts) {
    opts = opts || {};
    opts.credentials = 'same-origin';
    return fetch(path, opts);
  }

  // 事件委托：提交审核按钮优先，整卡点击 → 新标签打开草稿
  listEl.addEventListener('click', function(e) {
    const publishBtn = e.target && e.target.closest && e.target.closest('.sb-publish-btn');
    if (publishBtn) {
      e.stopPropagation();
      onPublishClick(publishBtn);
      return;
    }

    const deleteBtn = e.target && e.target.closest && e.target.closest('.sb-delete-btn');
    if (deleteBtn) {
      e.stopPropagation();
      onDeleteClick(deleteBtn);
      return;
    }

    const card = e.target && e.target.closest && e.target.closest('.sb-card');
    if (!card) return;
    const url = card.getAttribute('data-url');
    if (!url) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  });

  async function loadDrafts() {
    statsEl.textContent = '正在加载…';
    try {
      const r = await api('/api/drafts');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      if (!Array.isArray(data)) throw new Error('返回格式错误');
      window._sbAllDrafts = data;
      render(data);
    } catch (e) {
      statsEl.textContent = '⚠️ ' + e.message;
      listEl.innerHTML = '<div class="sb-empty">无法读取草稿列表</div>';
    }
  }

  async function onPublishClick(btn) {
    const path = btn.getAttribute('data-path');
    if (!path) return;
    if (!await fw.ui.confirm(
      '上线后草稿文件将移动到站点根目录，并出现在主站导航中。\n\n' +
      '注意：上线后无法通过沙盒站撤回，需要手动操作 GitHub。',
      { title: '提交审核', type: 'warn' }
    )) return;

    btn.disabled = true;
    btn.textContent = '提交中…';

    try {
      const r = await api('/api/submit-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: path })
      });
      const data = await r.json();

      if (r.ok) {
        await fw.ui.alert(
          '已提交：' + data.path + '\n\nCloudflare Pages 正在重新部署，约 1 分钟后访问主站即可看到。',
          { type: 'success' }
        );
        loadDrafts();
        return;
      }
      await fw.ui.alert('提交失败：' + (data.error || '未知错误'), { type: 'error' });
    } catch (e) {
      await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
    }

    btn.disabled = false;
    btn.textContent = '提交审核';
  }

  async function onDeleteClick(btn) {
    const path = btn.getAttribute('data-path');
    const title = btn.getAttribute('data-title') || path;
    if (!path) return;

    const ok = await fw.ui.confirm(
      '确定删除草稿《' + title + '》？\n\n' +
      '草稿文件会被永久删除，无法恢复。\n\n' +
      '如果该草稿有对应的审核记录，也会一并清除。',
      { title: '删除草稿', type: 'danger', okLabel: '删除' }
    );
    if (!ok) return;

    btn.disabled = true;
    btn.textContent = '删除中…';

    try {
      const r = await api('/api/delete-page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: path })
      });
      const data = await r.json();

      if (r.ok && data.success) {
        await fw.ui.alert('草稿已删除。', { type: 'success' });
        loadDrafts();
        return;
      }
      await fw.ui.alert('删除失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
    } catch (e) {
      await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
    }

    btn.disabled = false;
    btn.textContent = '删除';
  }

  function render(drafts) {
    const kw = (searchInput && searchInput.value || '').trim().toLowerCase();
    let filtered = drafts;
    if (kw) {
      filtered = drafts.filter(function(d) {
        const hay = [
          d.title || '',
          d.path || '',
          d.author || '',
          (Array.isArray(d.tags) ? d.tags.join(' ') : '')
        ].join(' ').toLowerCase();
        return hay.indexOf(kw) !== -1;
      });
    }

    if (!filtered.length) {
      statsEl.textContent = kw
        ? '匹配 ' + filtered.length + ' / ' + drafts.length + ' 个草稿'
        : '共 0 个草稿';
      listEl.innerHTML = '<div class="sb-empty">' +
        (kw ? '没有匹配的草稿' : '暂无草稿') +
        '</div>';
      return;
    }

    filtered.sort(function(a, b) {
      return (b.date || '').localeCompare(a.date || '');
    });

    statsEl.textContent = kw
      ? '匹配 ' + filtered.length + ' / ' + drafts.length + ' 个草稿'
      : '共 ' + drafts.length + ' 个草稿';

    listEl.innerHTML = filtered.map(function(d) {
      const sk = d.status || 'pending';
      const metaLines = [
        '<div class="sb-meta-line"><span class="sb-badge ' + esc(sk) + '">' +
          esc(STATUS_LABEL[sk] || sk) + '</span></div>'
      ];
      if (d.author) {
        const authorHtml = (typeof window.fw.displayNameById === 'function')
          ? window.fw.displayNameById(d.authorId, d.author)
          : window.fw.displayName(d.author, d.authorId);
        metaLines.push('<div class="sb-meta-line">by ' + authorHtml + '</div>');
      }
      if (d.date) {
        metaLines.push('<div class="sb-meta-line">' + esc(d.date) + '</div>');
      }

      const tagsHtml = (d.tags && d.tags.length)
        ? '<div class="sb-tags">' +
            d.tags.map(function(t) { return '<span>' + esc(t) + '</span>'; }).join('') +
          '</div>'
        : '';

      const draftUrl = '/' + String(d.path).replace(/^\//, '');

      const cu = fw.getCurrentUser && fw.getCurrentUser();
      const canPublish = cu && d.authorId === cu.id;

      let publishBtn = '';
      if (canPublish && d.status !== 'ready') {
        publishBtn = '<button type="button" class="sb-publish-btn" data-path="' + esc(d.path) + '">提交审核</button>';
      } else if (d.status === 'ready') {
        publishBtn = '<span class="sb-published-tag">已上线</span>';
      }

      // 作者本人可删除自己的草稿
      let deleteBtn = '';
      if (canPublish) {
        deleteBtn = '<button type="button" class="sb-delete-btn" data-path="' + esc(d.path) + '" data-title="' + esc(fw.util.stripHtmlStrict(d.title)) + '" title="删除草稿">删除</button>';
      }

      return '<div class="sb-card" data-url="' + esc(draftUrl) + '">' +
        '<div class="sb-title">' + esc(fw.util.stripHtmlStrict(d.title)) + '</div>' +
        '<div class="sb-meta">' + metaLines.join('') + '</div>' +
        '<div class="sb-tags-wrap">' + tagsHtml + '</div>' +
        '<div class="sb-actions-wrap">' + publishBtn + deleteBtn + '</div>' +
      '</div>';
    }).join('');
  }

  // 搜索框实时过滤（防抖 200ms）
  if (searchInput) {
    let searchTimer = null;
    searchInput.addEventListener('input', function() {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function() {
        if (window._sbAllDrafts) render(window._sbAllDrafts);
      }, 200);
    });
  }

  // 登录/登出后重载列表
  window.addEventListener('authchange', function() {
    loadDrafts();
  });

  loadDrafts();
})();