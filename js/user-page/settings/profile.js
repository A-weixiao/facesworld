// 用户页面：设置面板 · 资料
//
// 头像上传（居中裁剪为 256×256 PNG）、个人简介编辑（基础模式纯文本，
// 高级模式 HTML + CSS）、用户名与密码修改。
//
// 输入型模态框工厂（createInputModal）与两个改凭据的弹窗也在这里 ——
// 它们只被本文档内部的「用户名与密码」一段使用，没有跨模块消费者，
// 所以不必挂到 ctx 上。

(function () {
  'use strict';

  window.fw.userPage.register('settings.profile', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;
    const username = ctx.username;
    // 简介初值来自服务端注入的 userPageData（bio / bio_css）。
    // 拆分前是外层 IIFE 的 data，这里必须显式绑定。
    const data = ctx.data;

    // ---------- 头像上传 ----------

    const avatarBtn = el('usEditAvatar');
    if (avatarBtn) {
      avatarBtn.addEventListener('click', function () {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.addEventListener('change', function () {
          const file = input.files && input.files[0];
          if (!file) return;
          if (file.size > 5 * 1024 * 1024) {
            fw.ui.alert('原图不能超过 5MB');
            return;
          }
          const reader = new FileReader();
          reader.onload = function () {
            const img = new Image();
            img.onload = async function () {
              // 居中裁剪为 256×256。短边为裁剪边长。
              const size = Math.min(img.width, img.height);
              const sx = (img.width - size) / 2;
              const sy = (img.height - size) / 2;
              const canvas = document.createElement('canvas');
              canvas.width = 256;
              canvas.height = 256;
              const ctx = canvas.getContext('2d');
              ctx.drawImage(img, sx, sy, size, size, 0, 0, 256, 256);
              const dataUrl = canvas.toDataURL('image/png');

              avatarBtn.disabled = true;
              avatarBtn.textContent = '上传中…';

              try {
                const r = await fetch('/api/account/update-profile', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ avatar: dataUrl }),
                });
                const res = await r.json();

                if (r.ok) {
                  location.reload();
                  return;
                }
                await fw.ui.alert('上传失败：' + ((res && res.error) || '未知错误'), {
                  type: 'error',
                });
              } catch (e) {
                await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
              }

              avatarBtn.disabled = false;
              avatarBtn.textContent = '更改头像';
            };
            img.onerror = function () {
              fw.ui.alert('图片格式无法解析', { type: 'error' });
            };
            img.src = reader.result;
          };
          reader.readAsDataURL(file);
        });
        input.click();
      });
    }


    // ---------- 个人简介编辑 ----------
    //
    // 两种模式：
    //   基础模式  纯文本，换行自动分段为 <p>，不保留 CSS
    //   高级模式  HTML 与 CSS 原文编辑
    //
    // 初始模式由现有 bio 是否包含 HTML 标签决定。

    const bioBtn = el('usEditBio');
    const bioEditor = el('bioEditor');
    const bioSimple = el('bioSimple');
    const bioTextarea = el('bioTextarea');
    const bioAdvanced = el('bioAdvanced');
    const bioCss = el('bioCss');
    const bioHtml = el('bioHtml');
    const bioAdvancedToggle = el('bioAdvancedToggle');
    const bioCancel = el('bioCancel');
    const bioSave = el('bioSave');

    function textToHtml(text) {
      const lines = String(text || '').split(/\r?\n/);
      const out = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.trim() === '') continue;
        const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        out.push('<p>' + escaped + '</p>');
      }
      return out.join('\n');
    }

    // HTML → 纯文本。切换模式时同步。
    function htmlToText(html) {
      const tmp = document.createElement('div');
      tmp.innerHTML = String(html || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<\/div>/gi, '\n')
        .replace(/<\/li>/gi, '\n');
      return (tmp.textContent || tmp.innerText || '').replace(/\n{2,}/g, '\n').trim();
    }

    function setMode(mode) {
      if (mode === 'advanced') {
        bioHtml.value = textToHtml(bioTextarea.value);
        bioSimple.hidden = true;
        bioAdvanced.hidden = false;
        bioAdvancedToggle.textContent = '基础设置';
      } else {
        bioTextarea.value = htmlToText(bioHtml.value);
        bioAdvanced.hidden = true;
        bioSimple.hidden = false;
        bioAdvancedToggle.textContent = '高级设置';
      }
    }

    if (bioBtn && bioEditor) {
      bioBtn.addEventListener('click', function () {
        const rawBio = data.bio || '';
        const rawCss = data.bio_css || '';

        const hasHtml = /<[a-z][^>]*>/i.test(rawBio);

        bioHtml.value = rawBio;
        bioCss.value = rawCss;

        if (hasHtml) {
          bioTextarea.value = '';
          bioSimple.hidden = true;
          bioAdvanced.hidden = false;
          bioAdvancedToggle.textContent = '基础设置';
        } else {
          bioTextarea.value = rawBio;
          bioSimple.hidden = false;
          bioAdvanced.hidden = true;
          bioAdvancedToggle.textContent = '高级设置';
        }

        bioEditor.hidden = false;
        bioBtn.disabled = true;
        bioBtn.textContent = '编辑中…';

        setTimeout(function () {
          (hasHtml ? bioHtml : bioTextarea).focus();
        }, 50);
      });

      bioAdvancedToggle.addEventListener('click', function () {
        setMode(bioAdvanced.hidden ? 'advanced' : 'basic');
      });

      bioCancel.addEventListener('click', function () {
        bioEditor.hidden = true;
        bioBtn.disabled = false;
        bioBtn.textContent = '更改个人简介';
      });

      bioSave.addEventListener('click', async function () {
        let bioValue, cssValue;

        if (bioAdvanced.hidden) {
          bioValue = textToHtml(bioTextarea.value);
          cssValue = '';
        } else {
          bioValue = bioHtml.value.trim();
          cssValue = bioCss.value.trim();
        }

        if (bioValue.length > 20000) {
          await fw.ui.alert('个人简介过长（超过 20000 字符）', { type: 'warn' });
          return;
        }
        if (cssValue.length > 20000) {
          await fw.ui.alert('CSS 过长（超过 20000 字符）', { type: 'warn' });
          return;
        }

        bioSave.disabled = true;
        bioSave.textContent = '保存中…';

        try {
          const r = await fetch('/api/account/update-profile', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bio: bioValue, bio_css: cssValue }),
          });
          const res = await r.json();

          if (r.ok) {
            location.reload();
            return;
          }
          await fw.ui.alert('保存失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        bioSave.disabled = false;
        bioSave.textContent = '保存';
      });
    }


    // ---------- 用户名与密码 ----------

    const changeUsernameBtn = el('usChangeUsername');
    if (changeUsernameBtn) {
      changeUsernameBtn.addEventListener('click', function () {
        openChangeUsernameModal();
      });
    }

    const changePasswordBtn = el('usChangePassword');
    if (changePasswordBtn) {
      changePasswordBtn.addEventListener('click', function () {
        openChangePasswordModal();
      });
    }


    // ============================================================
    // 输入型模态框工厂
    // ============================================================
    //
    // opts.fields     [{ id, type, placeholder, autocomplete }]
    // opts.validate   (values) => string | null
    // opts.onSubmit   async (values, { submitBtn, close, errEl }) => void
    //
    // 输入框回车提交。校验失败时在错误区显示信息，不关闭弹窗。
    // 提交按钮在 onSubmit 执行期间禁用。

    function createInputModal(opts) {
      const old = document.getElementById(opts.id);
      if (old) old.parentNode.removeChild(old);

      const fieldsHtml = opts.fields
        .map(function (f) {
          return `<div class="ui-modal-input-wrap">
          <input type="${f.type || 'text'}" class="ui-modal-input" id="${f.id}" placeholder="${f.placeholder || ''}" autocomplete="${f.autocomplete || 'off'}">
        </div>`;
        })
        .join('');

      const overlay = document.createElement('div');
      overlay.className = 'ui-modal';
      overlay.id = opts.id;
      overlay.innerHTML = `
        <div class="ui-modal-box">
          <div class="ui-modal-title">${opts.title}</div>
          ${opts.message ? '<div class="ui-modal-message">' + opts.message + '</div>' : ''}
          ${fieldsHtml}
          <div class="ui-modal-error" id="${opts.id}-error"></div>
          <div class="ui-modal-actions">
            <button type="button" class="ui-modal-btn" id="${opts.id}-cancel">取消</button>
            <button type="button" class="ui-modal-btn primary" id="${opts.id}-submit">${opts.submitLabel || '确认'}</button>
          </div>
        </div>`;

      document.body.appendChild(overlay);
      requestAnimationFrame(function () {
        overlay.classList.add('show');
      });

      const errEl = overlay.querySelector('#' + opts.id + '-error');
      const cancelBtn = overlay.querySelector('#' + opts.id + '-cancel');
      const submitBtn = overlay.querySelector('#' + opts.id + '-submit');
      const inputs = opts.fields.map(function (f) {
        return overlay.querySelector('#' + f.id);
      });

      setTimeout(function () {
        inputs[0].focus();
      }, 60);

      function close() {
        overlay.classList.remove('show');
        setTimeout(function () {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
      }

      cancelBtn.addEventListener('click', close);
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) close();
      });

      submitBtn.addEventListener('click', async function () {
        const values = {};
        opts.fields.forEach(function (f, i) {
          values[f.id] = inputs[i].value;
        });

        const err = opts.validate ? opts.validate(values) : null;
        if (err) {
          errEl.textContent = err;
          return;
        }

        submitBtn.disabled = true;
        const oldText = submitBtn.textContent;
        submitBtn.textContent = opts.submittingLabel || '处理中…';
        errEl.textContent = '';

        try {
          await opts.onSubmit(values, { submitBtn, close, errEl });
        } catch (e) {
          // 调用方未捕获异常时在此显示，避免静默丢失
          if (errEl) errEl.textContent = '出错了：' + ((e && e.message) || e);
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = oldText;
        }
      });

      inputs.forEach(function (inp) {
        inp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') submitBtn.click();
        });
        inp.addEventListener('input', function () {
          errEl.textContent = '';
        });
      });
    }

    function openChangeUsernameModal() {
      createInputModal({
        id: 'changeUsernameModal',
        title: '更改用户名',
        message: '改用户名会同步更新你发布的所有页面、草稿和评论中的署名。<br>此操作无法撤销。',
        submitLabel: '确认更改',
        submittingLabel: '更改中…',
        fields: [
          { id: 'cuNew', type: 'text', placeholder: '新用户名（3-20 字符）', autocomplete: 'off' },
          {
            id: 'cuPwd',
            type: 'password',
            placeholder: '当前密码',
            autocomplete: 'current-password',
          },
        ],
        validate: function (v) {
          if (!v.cuNew.trim()) return '请填写新用户名';
          if (!v.cuPwd) return '请输入密码';
          if (v.cuNew.trim() === username) return '新用户名和当前用户名相同';
          return null;
        },
        onSubmit: async function (v, { close, errEl }) {
          try {
            const r = await fetch('/api/account/change-username', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ newUsername: v.cuNew.trim(), password: v.cuPwd }),
            });
            const res = await r.json();

            if (r.ok && res.success) {
              close();
              // 主页地址是 /users/<uid>，改用户名不影响 URL，无需跳转，
              // 原地刷新即可看到新名字。
              await fw.ui.alert('用户名已改为「' + res.username + '」', {
                type: 'success',
              });
              location.reload();
              return;
            }
            errEl.textContent = (res && res.error) || '更改失败';
          } catch (e) {
            errEl.textContent = '网络错误：' + e.message;
          }
        },
      });
    }

    function openChangePasswordModal() {
      createInputModal({
        id: 'changePasswordModal',
        title: '更改密码',
        submitLabel: '确认更改',
        submittingLabel: '更改中…',
        fields: [
          {
            id: 'cpOld',
            type: 'password',
            placeholder: '当前密码',
            autocomplete: 'current-password',
          },
          {
            id: 'cpNew',
            type: 'password',
            placeholder: '新密码（至少 8 位）',
            autocomplete: 'new-password',
          },
          {
            id: 'cpConfirm',
            type: 'password',
            placeholder: '再次输入新密码',
            autocomplete: 'new-password',
          },
        ],
        validate: function (v) {
          if (!v.cpOld) return '请输入当前密码';
          if (!v.cpNew) return '请输入新密码';
          if (v.cpNew.length < 8) return '密码至少需要 8 位';
          if (v.cpNew !== v.cpConfirm) return '两次输入的新密码不一致';
          if (v.cpNew === v.cpOld) return '新密码不能和旧密码相同';
          return null;
        },
        onSubmit: async function (v, { close, errEl }) {
          try {
            const r = await fetch('/api/account/change-password', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ oldPassword: v.cpOld, newPassword: v.cpNew }),
            });
            const res = await r.json();

            if (r.ok && res.success) {
              close();
              await fw.ui.alert('密码已更改。', { type: 'success' });
              return;
            }
            errEl.textContent = (res && res.error) || '更改失败';
          } catch (e) {
            errEl.textContent = '网络错误：' + e.message;
          }
        },
      });
    }
  });
})();
