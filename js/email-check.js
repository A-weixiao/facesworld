// 邮箱可用性校验 —— 前端侧的"不支持的邮箱"提示
//
// 背景：本站用 Resend 发信，且发件域缺少 DKIM/DMARC 记录，国内主流邮箱
// （尤其网易 163/126）会直接拒收或判为垃圾邮件。与其让用户等到点完
// "获取验证码"才失败，不如在输入框失焦时就提示。
//
// 策略：白名单式。只有明确可送达的邮箱放行；其余给出提示，但**不阻止
// 提交**——判断可能过时，真拒收时后端仍会返回错误，用户也有机会再用。
// 这比硬性拦截安全：万一某家邮箱后来能收了，用户不会被卡死在输入框。

(function M11_emailCheck() {
  'use strict';

  // 明确收不到的域名（主要是国内免费邮箱与企业邮）
  // 依据：发件域无 DKIM/DMARC，国内邮箱服务商普遍从严处理。
  const BLOCKED_DOMAINS = [
    '163.com',
    '126.com',
    'yeah.net',
    '188.com',
    'vip.163.com',
    'vip.126.com',
    '139.com',
    '189.cn',
    '21cn.com',
    'sohu.com',
    'sina.com',
    'sina.cn',
    'qq.com',
    'foxmail.com',
    'aliyun.com',
    '263.net',
    'china.com',
    'tom.com',
  ];

  // 一般能收到的（国外主流 + 常见免费邮箱）
  const TRUSTED_DOMAINS = [
    'gmail.com',
    'outlook.com',
    'hotmail.com',
    'live.com',
    'yahoo.com',
    'icloud.com',
    'me.com',
    'proton.me',
    'protonmail.com',
    'gmx.com',
    'zoho.com',
    'yandex.com',
    'mail.ru',
    'aol.com',
    'fastmail.com',
    'qq.com.cn',
  ];

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function normalize(email) {
    return String(email || '')
      .trim()
      .toLowerCase();
  }

  function domainOf(email) {
    const e = normalize(email);
    const at = e.lastIndexOf('@');
    return at < 0 ? '' : e.slice(at + 1);
  }

  /**
   * 检查邮箱能否接收本站邮件。
   * @returns {{level: 'ok'|'warn'|'error'|'empty', message: string}}
   */
  function checkEmail(email) {
    const e = normalize(email);

    if (!e) {
      return { level: 'empty', message: '' };
    }

    if (!EMAIL_RE.test(e)) {
      return { level: 'error', message: '邮箱格式不正确' };
    }

    const domain = domainOf(e);

    // 精确匹配或子域匹配（如 mail.163.com 也算 163）
    function matches(list) {
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (domain === d || domain.endsWith('.' + d)) return true;
      }
      return false;
    }

    if (matches(BLOCKED_DOMAINS)) {
      return {
        level: 'warn',
        message:
          '该邮箱可能收不到本站邮件（发件方被多数国内邮箱拦截），建议换 Gmail / Outlook / QQ 之外的邮箱',
      };
    }

    if (matches(TRUSTED_DOMAINS)) {
      return { level: 'ok', message: '' };
    }

    // 未知域名：放行，但不给保证
    return { level: 'ok', message: '' };
  }

  /**
   * 把一个 input 元素接上实时校验。
   * 校验结果通过 CSS 类与一个提示元素呈现：
   *   .em-invalid  输入框变红
   *   紧随其后的 .em-hint 显示小字
   *
   * @param {HTMLInputElement} input
   * @param {Object} [opts]
   *   opts.hintEl  已有的提示元素；不传则自动创建一个
   *   opts.onChange 校验结果变化时回调 (result) => void
   */
  function attach(input, opts) {
    if (!input || input.__fwEmailBound) return null;
    input.__fwEmailBound = true;
    opts = opts || {};

    // 提示元素
    let hint = opts.hintEl || null;
    if (!hint) {
      hint = document.createElement('div');
      hint.className = 'em-hint';
      input.parentNode.insertBefore(hint, input.nextSibling);
    }

    function apply() {
      const res = checkEmail(input.value);
      const isBad = res.level === 'warn' || res.level === 'error';

      input.classList.toggle('em-invalid', isBad);
      hint.textContent = res.message || '';
      hint.className = 'em-hint' + (isBad ? ' em-hint-show' : '');

      if (typeof opts.onChange === 'function') opts.onChange(res);
      return res;
    }

    input.addEventListener('blur', apply);
    input.addEventListener('change', apply);
    // 输入过程中只在原来是错误态时复检，避免边打字边红
    input.addEventListener('input', function () {
      if (input.classList.contains('em-invalid')) apply();
    });

    return {
      check: apply,
      getResult: function () {
        return checkEmail(input.value);
      },
    };
  }

  window.fw = window.fw || {};
  window.fw.emailCheck = {
    check: checkEmail,
    attach: attach,
    blocked: BLOCKED_DOMAINS,
    trusted: TRUSTED_DOMAINS,
  };
})();

// 样式：内联注入，避免改动 common.css
(function M11_emailCheckCSS() {
  'use strict';
  if (document.getElementById('email-check-style')) return;
  const css = `
/* 邮箱校验：不通过时输入框变红 */
input.em-invalid {
  border-color: #e05050 !important;
  outline-color: #e05050;
}
input.em-invalid:focus {
  border-color: #e05050 !important;
  box-shadow: 0 0 0 2px rgba(224, 80, 80, 0.18);
}
/* 提示小字：默认不占位，有内容时才出现 */
.em-hint {
  display: none;
  margin-top: 4px;
  font-size: 0.76rem;
  line-height: 1.5;
  color: #e0a050;
  word-break: break-word;
}
.em-hint.em-hint-show {
  display: block;
}
`;
  const style = document.createElement('style');
  style.id = 'email-check-style';
  style.textContent = css;
  document.head.appendChild(style);
})();
