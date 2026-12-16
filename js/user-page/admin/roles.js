// 用户页面：管理面板 · 身份
//
// 仅站长可用：信任状态切换、接替站长身份（五重确认）。
// 两者都在改「谁有特殊权限」，放一起便于对照。

(function () {
  'use strict';

  window.fw.userPage.register('admin.roles', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;
    const username = ctx.username;
    const targetUserId = ctx.targetUserId;

    // ---------- 信任状态切换（仅站长） ----------
    //
    // 被信任用户修改个人简介时可绕过 HTML 与 CSS 白名单过滤。

    const trustToggle = el('uaToggleTrust');
    if (trustToggle) {
      trustToggle.addEventListener('click', async function () {
        const isCurrentlyTrusted = trustToggle.textContent.trim() === '不再信任此用户';
        const makeTrusted = !isCurrentlyTrusted;

        const ok = await fw.ui.confirm(
          makeTrusted
            ? '确定信任「' +
                username +
                '」？\n\n' +
                '该用户修改个人简介时可以绕过 HTML / CSS 白名单过滤。\n\n' +
                '只应信任你完全信赖的人。'
            : '确定取消信任「' + username + '」？',
          { title: makeTrusted ? '信任此用户' : '不再信任此用户', type: 'warn' },
        );
        if (!ok) return;

        trustToggle.disabled = true;
        const oldText = trustToggle.textContent;
        trustToggle.textContent = '处理中…';

        try {
          const r = await fetch('/api/moderation/set-trusted', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              targetId: targetUserId,
              trusted: makeTrusted,
            }),
          });
          const res = await r.json();

          if (r.ok && res.success) {
            await fw.ui.alert(
              '已' + (makeTrusted ? '信任' : '取消信任') + '「' + username + '」。',
              { type: 'success' },
            );
            location.reload();
            return;
          }
          await fw.ui.alert('失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        trustToggle.disabled = false;
        trustToggle.textContent = oldText;
      });
    }


    // ---------- 接替站长身份（仅站长） ----------
    //
    // 五重确认：一次警告、一次用户名输入、一次口令输入、一次数字输入、
    // 一次密码输入。口令与数字的内容硬编码，用于降低误操作概率。

    const transferBtn = el('uaTransferOwner');
    if (transferBtn) {
      transferBtn.addEventListener('click', async function () {
        if (
          !(await fw.ui.confirm(
            '你正在把「站长」身份转给用户：\n\n    ' +
              username +
              '\n\n' +
              '接替后：\n' +
              '  · 对方成为新站长\n' +
              '  · 你降为「旧站长」（权限等同管理员）\n\n' +
              '此操作不可逆，确定继续？',
            { title: '接替站长身份', type: 'danger' },
          ))
        )
          return;

        if (
          !(await fw.ui.confirm(
            '真的要把站长身份转给「' +
              username +
              '」？\n\n' +
              '请认真考虑：接替后你无法通过任何界面把身份拿回来。',
            { title: '再次确认', type: 'danger' },
          ))
        )
          return;

        const inputName = await fw.ui.prompt('请输入对方的用户名以确认：\n\n    ' + username, {
          title: '第三次确认',
          type: 'danger',
          placeholder: username,
          validate: function (v) {
            if (String(v).trim() !== username) return '用户名不匹配';
            return null;
          },
        });
        if (inputName === null) return;

        const inputKeyword = await fw.ui.prompt(
          '请输入下面这句话（包含标点，一字不差）：\n\n    我确认接替站长身份，一切后果自负',
          {
            title: '第四次确认',
            type: 'danger',
            validate: function (v) {
              if (String(v).trim() !== '我确认接替站长身份，一切后果自负') return '文字不匹配';
              return null;
            },
          },
        );
        if (inputKeyword === null) return;

        const inputCount = await fw.ui.prompt(
          '请输入数字 ' + '3'.repeat(3) + ' 的阿拉伯数字形式：',
          {
            title: '第五次确认',
            type: 'danger',
            validate: function (v) {
              if (String(v).trim() !== '333') return '数字不匹配';
              return null;
            },
          },
        );
        if (inputCount === null) return;

        const password = await fw.ui.prompt('请输入你的账号密码以完成接替：', {
          title: '最后一步',
          type: 'danger',
          password: true,
          validate: function (v) {
            if (!v) return '密码不能为空';
            return null;
          },
        });
        if (password === null) return;

        transferBtn.disabled = true;
        transferBtn.textContent = '接替中…';

        try {
          const r = await fetch('/api/page/transfer-owner', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: username, password: password }),
          });
          const res = await r.json();

          if (r.ok) {
            await fw.ui.alert(
              '接替完成\n\n' +
                '新站长：' +
                res.newOwner +
                '\n' +
                '旧站长：' +
                res.formerOwner +
                '\n\n' +
                '将在 2 秒后返回主页。',
              { type: 'success' },
            );
            setTimeout(function () {
              location.href = '/';
            }, 2000);
            return;
          }
          await fw.ui.alert('接替失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        transferBtn.disabled = false;
        transferBtn.textContent = '接替站长身份';
      });
    }
  });
})();
