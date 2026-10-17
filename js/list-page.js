// 总览页面的编号列表
// 数据源：/api/pages（D1）
// 显示名：从页面 title 读取（含 " - " 时取最后一段）
// 子区域：region-xxx-N-M.html，只支持一层
//
// 用法（单组）：
//   window.fw.initListPage({
//     groups: [{ prefix, listContainerId, labelPrefix, faceClass, faceParts, linkClass }]
//   })
//
// 与旧版的区别：
//   · 不再用 list-names.json
//   · 不再有"添加名称"弹窗
//   · 显示名从页面 title 自动读取

(function() {
  'use strict';

  const MAX_NUM = 99;
  const MAX_SUB = 99;

  function escRe(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // 从 title 提取显示名：含 " - " 时取最后一段，否则原样
  // 保留 HTML（白名单标签 + class），供 .coast-blur 之类的特殊样式使用
  function extractName(rawTitle) {
    if (!rawTitle) return '';
    const html = window.fw.sanitizeHtml(String(rawTitle));
    const parts = html.split(/\s+-\s+/);
    return (parts.length > 1 ? parts[parts.length - 1] : html).trim();
  }

  // 生成 inline 表情 HTML
  function faceHtml(g) {
    if (!g.faceClass) return '';
    let html = '<span class="' + g.faceClass + '">';
    (g.faceParts || []).forEach(function(p) {
      html += '<span class="' + p[0] + '">' + p[1] + '</span>';
    });
    html += '</span>';
    return html;
  }

  window.fw.initListPage = function(cfg) {
    if (!cfg) return;

    const groups = cfg.groups;
    if (!Array.isArray(groups) || !groups.length) return;

    // ===== 1. 静态骨架：每个主位置 1-99 =====
    function renderGroup(g) {
      const ul = document.getElementById(g.listContainerId);
      if (!ul) return;

      const labelPrefix = g.labelPrefix || '';
      const fh = faceHtml(g);

      const buf = [];
      for (let i = 1; i <= MAX_NUM; i++) {
        const path = '/' + g.prefix + '-' + i + '.html';
        const label = g.faceClass
          ? labelPrefix + fh + ' -' + i + ' - '
          : g.prefix + '-' + i + ' - ';
        const aClass = g.linkClass ? ' class="' + g.linkClass + '"' : '';
        buf.push(
          '<li data-num="' + i + '">' +
            '<a href="' + path + '"' + aClass + '>' + label +
              '<span class="list-item-name" data-path="' + path + '">[No Data]</span>' +
            '</a>' +
          '</li>'
        );
      }
      ul.innerHTML = buf.join('');
    }
    groups.forEach(renderGroup);

    // ===== 2. 拉数据 =====
    fetch('/api/pages', { credentials: 'same-origin' })
      .then(function(r) { return r.ok ? r.json() : null; })
      .then(function(data) {
        if (!data || !Array.isArray(data.pages)) return;
        applyData(data.pages);
      })
      .catch(function() {});

    // ===== 3. 应用数据 =====
    function applyData(pages) {
      const map = {};
      pages.forEach(function(p) {
        const path = String(p.path || '').replace(/^\//, '');
        if (path) map[path] = p;
      });

      groups.forEach(function(g) {
        const mainRe = new RegExp('^' + escRe(g.prefix) + '-(\\d+)\\.html?$', 'i');
        const subRe  = new RegExp('^' + escRe(g.prefix) + '-(\\d+)-(\\d+)\\.html?$', 'i');

        // 收集所有子区域，按主编号分组
        const subsByMain = {};
        pages.forEach(function(p) {
          const path = String(p.path || '').replace(/^\//, '');
          const sm = path.match(subRe);
          if (!sm) return;
          const mainN = parseInt(sm[1], 10);
          const subN  = parseInt(sm[2], 10);
          if (!subsByMain[mainN]) subsByMain[mainN] = [];
          subsByMain[mainN].push({ num: subN, path: path, title: p.title });
        });

        // 遍历主 li，更新名称 + 插入子项
        const ul = document.getElementById(g.listContainerId);
        if (!ul) return;
        const fh = faceHtml(g);

        const lis = ul.querySelectorAll(':scope > li');
        lis.forEach(function(li) {
          const mainN = parseInt(li.getAttribute('data-num'), 10);
          const mainPath = g.prefix + '-' + mainN + '.html';
          const mainRec = map[mainPath];

          // 主区域显示名
          if (mainRec) {
            const nameEl = li.querySelector('.list-item-name');
            if (nameEl) {
              const display = extractName(mainRec.title);
              if (display) nameEl.innerHTML = display;
            }
          }

          // 清理旧的子项
          let next = li.nextElementSibling;
          while (next && next.classList.contains('sub')) {
            const toRemove = next;
            next = next.nextElementSibling;
            toRemove.parentNode.removeChild(toRemove);
          }

          // 插入新子项
          const subs = subsByMain[mainN] || [];
          subs.sort(function(a, b) { return a.num - b.num; });

          let anchor = li;
          subs.forEach(function(s) {
            const subLi = document.createElement('li');
            subLi.className = 'sub';
            const display = extractName(s.title);
            subLi.innerHTML =
              '<a href="/' + s.path + '" class="level-name">' +
                'Region ' + fh + ' -' + mainN + '.' + s.num + ' - ' +
                (display || '[No Data]') +
              '</a>';
            anchor.parentNode.insertBefore(subLi, anchor.nextSibling);
            anchor = subLi;
          });
        });
      });
    }
  };
})();