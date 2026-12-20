// 用户页面：关注按钮
//
// 所有访客可见。未登录时点击引导登录，不发请求。
// 初始状态由 GET /api/profile/follow 获取，成功后用返回的
// followerCount 更新按钮文字与计数。

(function () {
  'use strict';

  window.fw.userPage.register('follow', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;
    const targetUserId = ctx.targetUserId;

    const btn = el('uaFollowBtn');
    if (!btn) return;

    const labelEl = btn.querySelector('.follow-label');
    const countEl = btn.querySelector('.follow-count');
    let isFollowing = false;

    function render(followerCount) {
      btn.classList.toggle('is-following', isFollowing);
      labelEl.textContent = isFollowing ? '已关注' : '关注';
      countEl.textContent = followerCount > 0 ? ' · ' + followerCount : '';
    }

    (async function init() {
      // 未登录或页面未注入 targetUserId 时不要去请求，
      // 否则会发出 /api/profile/follow?targetId=undefined 并拿到 400。
      if (targetUserId == null || targetUserId === '' || targetUserId === 'undefined') return;
      try {
        const r = await fetch('/api/profile/follow?targetId=' + encodeURIComponent(targetUserId), {
          credentials: 'same-origin',
        });
        const d = await r.json();
        if (!r.ok || !d) return;
        isFollowing = !!d.isFollowing;
        render(d.followerCount || 0);
      } catch (e) {
        /* 静默 */
      }
    })();

    btn.addEventListener('click', async function () {
      const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
      if (!cu) {
        if (window.fw.openAuth) window.fw.openAuth('login');
        return;
      }
      if (btn.disabled) return;

      btn.disabled = true;
      const next = !isFollowing;

      try {
        const r = await fetch('/api/profile/follow', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetId: targetUserId,
            action: next ? 'follow' : 'unfollow',
          }),
        });
        const d = await r.json();
        if (r.ok && d.success) {
          isFollowing = next;
          render(d.followerCount || 0);
          // 点了关注后按钮弹一下（取消关注不弹）
          if (next && fw.util && fw.util.replayAnim) {
            fw.util.replayAnim(btn, 'fw-pop');
          }
        } else {
          fw.ui.alert('操作失败：' + ((d && d.error) || '未知错误'), { type: 'error' });
        }
      } catch (e) {
        fw.ui.alert('网络错误：' + e.message, { type: 'error' });
      } finally {
        btn.disabled = false;
      }
    });
  });
})();
