// 总览页面的编号列表
// 依赖：fw.sanitizeHtml
//
// 数据源：/api/page
// 显示名：从页面 title 读取。title 含 " - " 时取最后一段。
// 子区域：region-xxx-N-M.html 格式，仅支持一层。
//
// 用法：
//   window.fw.initListPage({
//     groups: [{ prefix, listContainerId, labelPrefix, faceClass,
//                faceParts, linkClass }]
//   })
//
// 与早期版本的区别：
//   不再使用 list-names.json
//   不再提供"添加名称"弹窗
//   显示名从页面 title 自动读取

(function () {
  'use strict';

  const MAX_NUM = 99;

  function escRe(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // 从 title 提取显示名。含 " - " 时取最后一段，否则原样返回。
  //
  // 保留 HTML（白名单标签与 class），供 .coast-blur 等特殊样式使用。
  function extractName(rawTitle) {
    if (!rawTitle) return '';
    const html = window.fw.sanitizeHtml(String(rawTitle));
    const parts = html.split(/\s+-\s+/);
    const name = (parts.length > 1 ? parts[parts.length - 1] : html).trim();
    return window.fw.renderFaceInTitle(name);
  }

  // 生成内联表情 HTML
  function faceHtml(g) {
    if (!g.faceClass) return '';
    let html = '<span class="' + g.faceClass + '">';
    (g.faceParts || []).forEach(function (p) {
      html += '<span class="' + p[0] + '">' + p[1] + '</span>';
    });
    html += '</span>';
    return html;
  }

  window.fw.initListPage = function (cfg) {
    if (!cfg) return;

    const groups = cfg.groups;
    if (!Array.isArray(groups) || !groups.length) return;

    // ============================================================
    // 静态骨架：每个主位置 1-99
    // ============================================================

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
          '<li data-num="' +
            i +
            '">' +
            '<a href="' +
            path +
            '"' +
            aClass +
            '>' +
            label +
            '<span class="list-item-name" data-path="' +
            path +
            '">[No Data]</span>' +
            '</a>' +
            '</li>',
        );
      }
      ul.innerHTML = buf.join('');
    }
    groups.forEach(renderGroup);

    // ============================================================
    // 拉取数据
    // ============================================================

    // 首屏闸门：等页面名称与子区域条目全部渲染完再放行，避免列表先以
    // [No Data] 骨架出现再被替换 / 撑高。
    const listTask = window.fw.fetchWithFallback('/api/page', '/json/pages.json').then(function (res) {
      if (!res.ok || !res.data) return;
      // API 返回 { pages: [...] }，镜像返回纯数组 [...]
      const pages = res.isFallback ? res.data : res.data.pages;
      if (Array.isArray(pages)) applyData(pages);
    });
    if (typeof window.fw.bootTask === 'function') {
      window.fw.bootTask(listTask);
    }

    // ============================================================
    // 应用数据
    // ============================================================
    //
    // 主区域：更新显示名。
    // 子区域：插入主区域条目之后。

    function applyData(pages) {
      const map = {};
      pages.forEach(function (p) {
        const path = String(p.path || '').replace(/^\//, '');
        if (path) map[path] = p;
      });

      groups.forEach(function (g) {
        const subRe = new RegExp('^' + escRe(g.prefix) + '-(\\d+)-(\\d+)\\.html?$', 'i');

        // 按主编号分组收集所有子区域
        const subsByMain = {};
        pages.forEach(function (p) {
          const path = String(p.path || '').replace(/^\//, '');
          const sm = path.match(subRe);
          if (!sm) return;
          const mainN = parseInt(sm[1], 10);
          const subN = parseInt(sm[2], 10);
          if (!subsByMain[mainN]) subsByMain[mainN] = [];
          subsByMain[mainN].push({ num: subN, path: path, title: p.title });
        });

        const ul = document.getElementById(g.listContainerId);
        if (!ul) return;
        const fh = faceHtml(g);

        // 只取**直接子项**的 <li>。
        //
        // 原先用 ul.querySelectorAll(':scope > li')。:scope 在 Safari 14 以下
        // 不支持，会抛 SyntaxError，整个 applyData 中断 —— 页面只剩 1–99 的
        // 静态骨架与 [No Data]。目标浏览器是 Chromium，但这里没必要赌。
        //
        // 改成遍历 children 再按 tagName 过滤：行为等价，零兼容风险。
        const lis = Array.prototype.filter.call(ul.children, function (child) {
          return child.tagName === 'LI';
        });
        lis.forEach(function (li) {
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

          // 清理旧的子项，避免重复渲染
          let next = li.nextElementSibling;
          while (next && next.classList.contains('sub')) {
            const toRemove = next;
            next = next.nextElementSibling;
            toRemove.parentNode.removeChild(toRemove);
          }

          // 插入新的子项，按编号升序
          const subs = subsByMain[mainN] || [];
          subs.sort(function (a, b) {
            return a.num - b.num;
          });

          let anchor = li;
          subs.forEach(function (s) {
            const subLi = document.createElement('li');
            subLi.className = 'sub';
            const display = extractName(s.title);
            subLi.innerHTML =
              '<a href="/' +
              s.path +
              '" class="level-name">' +
              'Region ' +
              fh +
              ' -' +
              mainN +
              '.' +
              s.num +
              ' - ' +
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
