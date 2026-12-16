// 用户页面：站内消息面板
//
// 仅本人可见。首次切到消息 Tab 时按需加载；进入页面时先拉一次
// 未读数用于红点。正文是 Markdown，展开时经 fw.renderMarkdown
// 渲染，有未读标记的同时调接口标为已读。

(function () {
  'use strict';

  window.fw.userPage.register('messages', function (ctx) {
    const fw = ctx.fw;

    const tab = document.getElementById('userMessagesTab');
    const badge = document.getElementById('userMessagesBadge');
    const listEl = document.getElementById('userMessagesList');
    if (!tab || !listEl) return;

    let loaded = false;
    let messages = [];

    function esc(s) {
      return window.fw.esc(s);
    }

    function updateBadge(n) {
      if (badge) {
        if (n > 0) {
          badge.textContent = n > 99 ? '99+' : String(n);
          badge.hidden = false;
        } else {
          badge.hidden = true;
        }
      }
      if (typeof window.fw.setUnreadBadge === 'function') {
        window.fw.setUnreadBadge(n);
      }
    }

    function renderList() {
      if (!messages.length) {
        listEl.innerHTML = '<div class="user-messages-empty">暂无消息</div>';
        return;
      }

      listEl.innerHTML = messages
        .map(function (m) {
          // silent = 1 表示用户已关闭该类型通知，不显示未读红竖条
          const isUnread = !m.read_at && !m.silent;

          let senderName;
          if (m.from_username) {
            senderName =
              typeof window.fw.displayName === 'function'
                ? window.fw.displayName(m.from_username, m.from_user_id)
                : esc(m.from_username);
          } else {
            senderName = '<span class="msg-sender-system">系统</span>';
          }

          // 预览文本：剥离 HTML 标签后压缩空白并截断
          const flat = String(m.content || '')
            .replace(/<[^>]*>/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          const preview = flat.length > 60 ? flat.slice(0, 60) + '…' : flat;

          return (
            '<div class="msg-item' +
            (isUnread ? ' msg-unread' : '') +
            '" ' +
            'data-id="' +
            esc(m.id) +
            '">' +
            '<span class="msg-sender">' +
            senderName +
            '</span>' +
            '<span class="msg-preview">' +
            esc(preview) +
            '</span>' +
            '<span class="msg-time">' +
            esc(fw.util.formatTime(m.created_at)) +
            '</span>' +
            '<div class="msg-detail" hidden></div>' +
            '</div>'
          );
        })
        .join('');
    }

    async function fetchMessages() {
      listEl.innerHTML = '<div class="user-messages-loading">正在加载…</div>';
      try {
        const r = await fetch('/api/messages', { credentials: 'same-origin' });
        const d = await r.json();
        if (!d || !Array.isArray(d.messages)) {
          listEl.innerHTML = '<div class="user-messages-empty">加载失败</div>';
          return;
        }
        messages = d.messages;
        updateBadge(d.unread || 0);
        renderList();
        loaded = true;
      } catch (e) {
        listEl.innerHTML =
          '<div class="user-messages-empty">网络错误：' + esc(e.message) + '</div>';
      }
    }

    // 点击展开 / 折叠。点击详情内的链接或在详情中选中文字时不折叠。
    listEl.addEventListener('click', async function (e) {
      const item = e.target.closest && e.target.closest('.msg-item');
      if (!item) return;

      if (e.target.closest && e.target.closest('.msg-detail a')) return;

      if (item.classList.contains('msg-expanded')) {
        const sel = window.getSelection();
        if (sel && sel.toString().length > 0) return;
      }

      const id = item.getAttribute('data-id');
      if (!id) return;
      const m = messages.find(function (x) {
        return x.id === id;
      });
      if (!m) return;

      const detailEl = item.querySelector('.msg-detail');

      if (item.classList.contains('msg-expanded')) {
        item.classList.remove('msg-expanded');
        detailEl.hidden = true;
        return;
      }

      item.classList.add('msg-expanded');
      detailEl.hidden = false;
      detailEl.innerHTML =
        typeof window.fw.renderMarkdown === 'function'
          ? window.fw.renderMarkdown(m.content)
          : esc(m.content).replace(/\n/g, '<br>');

      if (!m.read_at) {
        try {
          const r = await fetch('/api/messages', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: id }),
          });
          const res = await r.json();
          if (res && res.success) {
            m.read_at = Date.now();
            item.classList.remove('msg-unread');
            updateBadge(res.unread || 0);
          }
        } catch (e) {
          // 静默
        }
      }
    });

    tab.addEventListener('click', function () {
      if (!loaded) fetchMessages();
    });

    // 进入页面时拉取一次未读数
    (async function fetchUnread() {
      try {
        const r = await fetch('/api/messages', { credentials: 'same-origin' });
        const d = await r.json();
        if (d && typeof d.unread === 'number') {
          updateBadge(d.unread);
        }
      } catch (e) {
        // 静默
      }
    })();
  });
})();
