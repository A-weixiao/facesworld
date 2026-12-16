// 用户页面：设置面板 · 通知偏好
//
// 点赞 / 回复 / 提及三类通知各自可开关。改动即时提交，
// 失败时回滚下拉框到原值。

(function () {
  'use strict';

  window.fw.userPage.register('settings.notify', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;
    // 通知偏好的初始值来自服务端注入的 userPageData（notifyLike 等）。
    // 拆分前是外层 IIFE 的 data，这里必须显式绑定，否则 ReferenceError。
    const data = ctx.data;

    // ---------- 消息通知偏好 ----------
    //
    // 关闭某类型通知后，该类型消息仍会写入消息列表，但未读数不计入。

    function bindNotifySelect(id, key, payloadKey) {
      const selectEl = el(id);
      if (!selectEl) return;
      selectEl.value = data[key] ? '1' : '0';

      selectEl.addEventListener('change', async function () {
        const newVal = selectEl.value === '1';
        const oldVal = selectEl.value;
        selectEl.disabled = true;

        const payload = {};
        payload[payloadKey] = newVal;

        try {
          const r = await fetch('/api/account/update-preferences', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const res = await r.json();

          if (r.ok && res.success) {
            data[key] = newVal;
          } else {
            selectEl.value = oldVal;
            fw.ui.alert('保存失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          selectEl.value = oldVal;
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        } finally {
          selectEl.disabled = false;
        }
      });
    }

    bindNotifySelect('usNotifyLike', 'notifyLike', 'notifyLike');
    bindNotifySelect('usNotifyReply', 'notifyReply', 'notifyReply');
    bindNotifySelect('usNotifyMention', 'notifyMention', 'notifyMention');

  });
})();
