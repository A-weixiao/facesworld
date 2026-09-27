// 评级卡 Web Component
// 用法：<rating-card kind="..." level="..." grade="..." code="..." name="...">
//         <r-row pct="20">安全</r-row>
//         <r-row pct="30">动物级</r-row>
//         ...
//       </rating-card>

(function() {
  'use strict';

  var SCHEMAS = {
    survival: {
      typeLabel: '生存难度',
      kindLabel: 'REGION',
      attrs: ['安全', '稳定', '宜居', '危险存在']
    },
    creature: {
      typeLabel: '生物评级',
      kindLabel: 'ENTITY',
      attrs: ['危险度', '智力', '体型', '分布']
    },
    object: {
      typeLabel: '物品评级',
      kindLabel: 'OBJECT',
      attrs: ['危险度', '实用性', '稀有度', '稳定性']
    }
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
      return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
    });
  }

  // 把字符串里的 =) =( =| =∫ 转成表情 HTML
  // 与 drafts.js 的 renderFaceInTitle 保持一致的规则
  function renderFaces(text) {
    return String(text || '').replace(/=(\)|\(|\||∫)/g, function(m, sym) {
      if (sym === ')') {
        return '<span class="inline-smile"><span class="eq">=</span><span class="paren">)</span></span>';
      }
      if (sym === '(') {
        return '<span class="inline-cry"><span class="eq">=</span><span class="paren">(</span></span>';
      }
      if (sym === '|') {
        return '<span class="inline-flat"><span class="eq">=</span><span class="pipe">|</span></span>';
      }
      if (sym === '∫') {
        return '<span class="inline-joycry"><span class="eq">=</span><span class="mouth-char">∫</span></span>';
      }
      return m;
    });
  }

  function buildCard(host) {
    var kind = host.getAttribute('kind') || '';
    var schema = SCHEMAS[kind];
    if (!schema) return '';

    var level  = host.getAttribute('level') || 'unknown';
    var grade  = host.getAttribute('grade') || '?';
    var code   = host.getAttribute('code') || '';
    var name   = host.getAttribute('name') || '';

    // 读取所有 <r-row> 子元素
    var rowEls = host.querySelectorAll('r-row');
    var rows = [];
    for (var i = 0; i < rowEls.length; i++) {
      rows.push({
        value: (rowEls[i].textContent || '').trim(),
        pct: Number(rowEls[i].getAttribute('pct')) || 0
      });
    }

    // 属性行 HTML
    var rowsHtml = schema.attrs.map(function(label, i) {
      var r = rows[i] || { value: '—', pct: 0 };
      // 第一行自动高亮
      var isLevel = i === 0 ? ' is-level' : '';
      return '<div class="rating-row">' +
        '<span class="r-label">' + esc(label) + '</span>' +
        '<span class="r-bar" style="--v: ' + r.pct + '%;"></span>' +
        '<span class="r-value' + isLevel + '">' + esc(r.value) + '</span>' +
      '</div>';
    }).join('');

    // code 允许表情 HTML（用 renderFaces 转换 =) 等标记）
    var codeHtml = renderFaces(esc(code));

    return '<div class="rating-card kind-' + esc(kind) + '" data-level="' + esc(level) + '">' +
      '<div class="rating-side">' +
        '<span class="rating-type">' + esc(schema.typeLabel) + '</span>' +
        '<div class="rating-mark"><span class="rating-class">' + esc(grade) + '</span></div>' +
        '<span class="rating-id">' + codeHtml + '</span>' +
      '</div>' +
      '<div class="rating-main">' +
        '<div class="rating-top">' +
          '<span class="rating-name">' + esc(name) + '</span>' +
          '<span class="rating-kind-label">' + esc(schema.kindLabel) + '</span>' +
        '</div>' +
        '<div class="rating-attrs">' + rowsHtml + '</div>' +
      '</div>' +
    '</div>';
  }

  // 注册自定义元素
  if (window.customElements && !window.customElements.get('rating-card')) {
    window.customElements.define('rating-card', class extends HTMLElement {
      connectedCallback() {
        if (this._rendered) return;
        this._rendered = true;
        this.innerHTML = buildCard(this);
      }
    });
  }
})();