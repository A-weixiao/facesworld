// 用户页面：设置面板 · 站点维护
//
// 仅站长可见。目前只有「重建全站反链」一项。

(function () {
  'use strict';

  window.fw.userPage.register('settings.site', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;

    // ---------- 重建反链（仅站长） ----------
    //
    // 用于修复手动修改 GitHub 上的 HTML 后反链未更新的问题。

    const rebuildBtn = el('usRebuildBacklinks');
    if (rebuildBtn) {
      rebuildBtn.addEventListener('click', async function () {
        const ok = await fw.ui.confirm(
          '重建反链会扫描所有页面 HTML，可能需要几秒到几十秒。\n\n' +
            '用于修复：手动改 GitHub 上的 HTML 后反链没更新。\n\n' +
            '确定继续？',
          { title: '重建反链', type: 'warn' },
        );
        if (!ok) return;

        rebuildBtn.disabled = true;
        const oldText = rebuildBtn.textContent;
        rebuildBtn.textContent = '重建中…';

        try {
          const r = await fetch('/api/ops/rebuild', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'backlinks' }),
          });
          const res = await r.json();
          if (r.ok && res.success) {
            await fw.ui.alert(
              '反链重建完成。\n\n' +
                '扫描页面：' +
                (res.pageCount || 0) +
                ' 个\n' +
                '目标页面：' +
                (res.targetCount || 0) +
                ' 个',
              { type: 'success' },
            );
          } else {
            await fw.ui.alert('重建失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        } finally {
          rebuildBtn.disabled = false;
          rebuildBtn.textContent = oldText;
        }
      });
    }

  });
})();
