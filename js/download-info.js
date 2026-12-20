(function () {
  'use strict';

  const url = new URL(location.href);
  const id = url.searchParams.get('id');
  const container = document.getElementById('dlContent');

  if (!id) {
    container.innerHTML = '<h1>错误</h1><p>缺少资源 ID。</p>';
    return;
  }

  let activePlugins = [];

  // 并发拉两份数据，都到齐再渲染。
  //
  // 这里曾经有**两段完全相同的详情请求**：一段跟在 Promise.all 里，
  // 另一段又单独发一次，两段各带一个 render 与 catch。表现上通常看不出，
  // 但同一接口被请求两遍，慢的时候能撞上"先渲染一次、再被第二次覆盖"，
  // 也会在控制台留一条重复请求。
  //
  // 插件状态要在渲染前就绪（按钮文案「启用」/「禁用」依赖它），
  // 所以保留 Promise.all 的形式，只把重复的那段删掉。
  const fetchActive = fetch('/api/downloads/active')
    .then((r) => r.json())
    .then((d) => {
      if (d && d.plugins) activePlugins = d.plugins;
    })
    .catch(() => {});

  // 首屏闸门：等资源详情与插件状态都到位、渲染完再显示。
  const infoTask = Promise.all([fetchActive, fetch('/api/downloads/info?id=' + encodeURIComponent(id)).then((r) => r.json())])
    .then(([, data]) => {
      if (data.error) throw new Error(data.error);
      render(data.record);
    })
    .catch((e) => {
      container.innerHTML = '<h1>加载失败</h1><p>' + fw.esc(e.message) + '</p>';
    });
  if (typeof window.fw.bootTask === 'function') {
    window.fw.bootTask(infoTask);
  }

  function render(record) {
    const isExt = !!record.parent_id;
    const typeLabel = isExt ? (record.is_official ? '官方扩展' : '第三方扩展') : '主资源';
    const iconHtml = record.icon
      ? record.icon.startsWith('http') || record.icon.startsWith('/')
        ? `<img src="${fw.esc(record.icon)}" style="width:64px;height:64px;border-radius:8px;">`
        : `<span style="font-size:48px;">${record.icon}</span>`
      : '';

    // 依赖列表 HTML
    let depsHtml = '';
    if (record.dependencies && record.dependencies.length > 0) {
      depsHtml =
        '<div style="margin-top: 15px; background: var(--bg-card); padding: 10px 15px; border-radius: 4px; font-size: 0.9rem;">';
      depsHtml +=
        '<strong style="color: var(--text-primary);">依赖要求：</strong><ul style="margin: 5px 0 0 20px; padding: 0;">';
      record.dependencies.forEach((d) => {
        const color = d.type === 'required' ? '#e05050' : '#888';
        const label = d.type === 'required' ? '必须' : '可选';
        const extra = d.impact ? ` - ${d.impact}` : '';
        depsHtml += `<li style="color: ${color};">[${label}] ${d.name}${extra}</li>`;
      });
      depsHtml += '</ul></div>';
    }

    // 主按钮 HTML
    let btnHtml = '';
    let warningHtml = '';

    if (record.plugin_type === 'internal') {
      // 检查是否已启用
      const isEnabled = activePlugins.some((p) => p.id === record.id);
      if (isEnabled) {
        btnHtml = `<button type="button" class="ui-modal-btn" id="btnTogglePlugin" data-action="disable" data-id="${record.id}" style="color:#e05050; border-color:rgba(224,80,80,0.5);">禁用插件</button>`;
      } else {
        btnHtml = `<button type="button" class="ui-modal-btn primary" id="btnTogglePlugin" data-action="enable" data-id="${record.id}">启用插件</button>`;
      }

      warningHtml = `
        <div class="notice-box" style="border-left-color: #f0a030; background: rgba(240,160,48,0.08); margin-top: 15px; padding: 12px 16px;">
          <div class="text" style="font-size: 0.85rem; line-height: 1.6;">
            <strong>⚠️ 插件安全提示：</strong><br>
            站内插件（CSS/JS）将直接在当前页面运行。即使经过人工审核，也无法保证绝对安全。<br>
            <strong>强烈建议</strong>在启用前下载下方源代码，发送给你的 AI 助手审查是否存在恶意收集信息或篡改页面的代码。
          </div>
        </div>`;
    } else {
      // 外部资源：走统计接口下载
      if (record.main_file_url || record.source_code_url) {
        btnHtml = `<a href="/api/downloads/file?id=${record.id}" target="_blank" class="ui-modal-btn primary" style="text-decoration:none; display:inline-block;">下载本资源</a>`;
      } else {
        btnHtml = `<span style="color:var(--text-muted);">暂无可用的下载文件</span>`;
      }
    }

    // 删除按钮（仅站长或原作者可见）
    const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
    const canDelete = cu && (cu.is_owner || cu.id === record.author_id);
    let deleteBtnHtml = '';
    if (canDelete) {
      deleteBtnHtml = `<button type="button" class="ui-modal-btn danger" id="btnDeleteDl" style="margin-left:10px;">删除资源</button>`;
    }

    // 更新按钮（仅站长可见）。必须在这里算 —— 下面的 html 模板马上要用。
    let updateBtnHtml = '';
    if (cu && cu.is_owner) {
      updateBtnHtml =
        '<button type="button" class="acc-btn" id="btnUpdateDl" style="margin-left:10px;">更新资源</button>';
    }

    // 顶部结构
    let html = `
      <div style="display:flex; align-items:flex-start; gap:20px; margin-bottom: 20px;">
        <div>${iconHtml}</div>
        <div style="flex:1;">
          <h1 style="margin:0; font-size:1.8rem;">${fw.esc(record.name)} <span style="font-size:1rem;color:var(--text-muted);font-weight:normal;">${fw.esc(record.version)}</span></h1>
          <div style="color:var(--text-muted); font-size:0.9rem; margin-top:5px;">${fw.esc(record.os_support || '全平台适用')}</div>
          ${isExt ? `<div style="color:#e05050; font-size:0.9rem; margin-top:5px;">这是${typeLabel}，需要配合主包使用。</div>` : ''}
          <div style="margin-top:15px; display:flex; gap:10px;">${btnHtml}${updateBtnHtml}${deleteBtnHtml}</div>
          ${warningHtml}
          ${depsHtml}
        </div>
      </div>
      <hr class="hr-divider">`;

    // Tabs
    const tabs = [
      { id: 'intro', name: '介绍', content: record.text_intro },
      { id: 'license', name: '许可证', content: record.text_license },
      { id: 'log', name: '更新日志', content: record.text_changelog },
      {
        id: 'source',
        name: '源代码',
        content: record.source_code_url
          ? `<a href="${fw.esc(record.source_code_url)}" target="_blank">${fw.esc(record.source_code_url)}</a>`
          : '未提供',
      },
    ];

    // 如果是主包，且有附属包，加一个 Tab
    if (!isExt && record.extensions && record.extensions.length > 0) {
      let extHtml = '<ul style="padding-left:20px;">';
      record.extensions.forEach((e) => {
        const tag = e.is_official
          ? '<span style="color:#50c878;">[官方]</span>'
          : '<span style="color:#7aa0c8;">[第三方]</span>';
        extHtml += `<li>${tag} <a href="/download/info.html?id=${e.id}">${fw.esc(e.name)}</a></li>`;
      });
      extHtml += '</ul>';
      tabs.push({ id: 'exts', name: `附属包 (${record.extensions.length})`, content: extHtml });
    }

    html += '<div class="wiki-tabs"><ul class="wiki-tabs-nav">';
    tabs.forEach((t, i) => {
      html += `<li class="${i === 0 ? 'active' : ''}"><a href="#" data-tab="${t.id}">${t.name}</a></li>`;
    });
    html += '</ul><div class="wiki-tabs-content">';
    tabs.forEach((t, i) => {
      let content = t.content || '';
      if (t.id === 'intro' || t.id === 'log') {
        content = window.fw.renderMarkdown(content);
      }
      html += `<div class="wiki-tab-pane ${i === 0 ? 'active' : ''}" data-tab="${t.id}">${content}</div>`;
    });
    html += '</div></div>';

    container.innerHTML = html;

    // 追加版权投诉入口
    const footerNotice = document.createElement('div');
    footerNotice.style =
      'margin-top: 40px; padding-top: 20px; border-top: 1px dashed var(--border-light); font-size: 0.8rem; color: var(--text-muted); text-align: center;';
    footerNotice.innerHTML = `
      本资源由用户提供，本站仅提供存储与展示。若该资源侵犯了您的权益，请<a href="/privacy#版权投诉" style="color:var(--text-link);">联系我们</a>，我们将依法核实并处理。
    `;
    container.appendChild(footerNotice);

    const updateBtn = document.getElementById('btnUpdateDl');
    if (updateBtn) {
      updateBtn.onclick = async () => {
        // 极简版：用 prompt 获取版本和更新说明，用原生 input 选文件
        const newVer = await window.fw.ui.prompt('请输入新版本号（如 v1.1.0）:', {
          defaultValue: record.version,
        });
        if (!newVer || !/^v\d+\.\d+\.\d+$/.test(newVer)) {
          return window.fw.ui.alert('版本号格式错误');
        }

        const note = await window.fw.ui.prompt('本次更新内容（一句话）:');
        if (note === null) return;

        // 创建一个隐藏的 file input 让用户选新包
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.onchange = async () => {
          const file = fileInput.files[0];
          let base64 = null;
          if (file) {
            if (file.size > 10 * 1024 * 1024) return window.fw.ui.alert('文件超过 10MB');
            base64 = await new Promise((r) => {
              const reader = new FileReader();
              reader.onload = () => r(reader.result);
              reader.readAsDataURL(file);
            });
          }

          updateBtn.disabled = true;
          updateBtn.textContent = '更新中...';

          const res = await fetch('/api/downloads', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: record.id,
              version: newVer,
              update_note: note,
              main_file_data: base64,
            }),
          });
          const data = await res.json();

          if (res.ok) {
            window.fw.ui.alert('更新成功', { type: 'success' }).then(() => location.reload());
          } else {
            window.fw.ui.alert(data.error, { type: 'error' });
            updateBtn.disabled = false;
            updateBtn.textContent = '更新资源';
          }
        };
        fileInput.click();
      };
    }

    // 判断是否是站长
    const user = window.fw.getCurrentUser && window.fw.getCurrentUser();
    const isOwner = user && user.is_owner;

    // 「更新资源」按钮要在上面那段 html 里就用到，所以必须在那里之前算好。
    //
    // 这里原先是：
    //   第 111 行就用了 ${updateBtnHtml}
    //   第 230 行才 let updateBtnHtml = ''
    // 这是 let 的暂时性死区 —— 渲染直接抛
    //   ReferenceError: Cannot access 'updateBtnHtml' before initialization
    // 整个详情页只剩「加载失败」。
    //
    // 更要紧的是紧接着第 236 行还有一句占位残留：
    //   html = `... <div ...>${btnHtml}${updateBtnHtml}</div> ...`;
    // 它把前面拼好的整个 html（标题、按钮、Tabs）覆盖成一个字面量 "..."。
    // 两处叠在一起，详情页从来没有正常渲染过。

    // 绑定插件启用按钮
    const toggleBtn = document.getElementById('btnTogglePlugin');
    if (toggleBtn) {
      toggleBtn.onclick = async () => {
        const action = toggleBtn.getAttribute('data-action');
        toggleBtn.disabled = true;
        toggleBtn.textContent = action === 'enable' ? '启用中...' : '禁用中...';

        const res = await fetch('/api/downloads/enable', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ download_id: record.id, action: action }),
        });

        if (!res.ok) {
          fw.ui.alert('操作失败', { type: 'error' });
          toggleBtn.disabled = false;
          toggleBtn.textContent = action === 'enable' ? '启用插件' : '禁用插件';
          return;
        }

        // ---- 启用成功 ----
        //
        // 不刷新页面。原先 location.reload() 有三个问题：
        //   1. 用户在页面下方的滚动位置、展开的详情全丢
        //   2. 刷新后没有任何"刚才发生了什么"的提示，用户不确定是否生效
        //   3. CSS 插件要等整页重载完才注入，反馈延迟明显
        //
        // 改为就地处理：插 <link> 立即生效，同时给一条带动作的提示。
        if (action === 'enable') {
          applyPluginStyle(record);

          toggleBtn.setAttribute('data-action', 'disable');
          toggleBtn.textContent = '禁用插件';
          toggleBtn.disabled = false;

          // 更新本地缓存，避免同一页面内重复判断出错
          if (!activePlugins.some((p) => p.id === record.id)) {
            activePlugins.push({ id: record.id });
          }

          // Toast：文案固定，动作链接"立即应用"带下划线（CSS 里做的）
          if (fw.ui && fw.ui.toast) {
            fw.ui.toast('已启用插件', {
              type: 'success',
              // 停留久一点：用户要读文案 + 决定点不点
              ms: 6000,
              action: {
                label: '立即应用',
                onClick: function () {
                  applyPluginStyle(record);
                  fw.ui.toast('样式已应用', { type: 'success', ms: 2500 });
                },
              },
            });
          }
        } else {
          // ---- 禁用成功 ----
          removePluginStyle(record);
          toggleBtn.setAttribute('data-action', 'enable');
          toggleBtn.textContent = '启用插件';
          toggleBtn.disabled = false;

          activePlugins = activePlugins.filter((p) => p.id !== record.id);
          if (fw.ui && fw.ui.toast) {
            fw.ui.toast('已禁用插件', { type: 'info' });
          }
        }
      };
    }

    /**
     * 把插件的 CSS 插进当前页面。已插过则不动。
     *
     * 只处理 .css —— 与 js/plugins.js 的能力边界保持一致（目前仅支持 CSS）。
     */
    function applyPluginStyle(rec) {
      const url = String(rec.main_file_url || '').split(/[?#]/)[0];
      if (!/\.css$/i.test(url)) return false;

      if (document.querySelector('link[data-plugin-id="' + rec.id + '"]')) {
        return true;
      }

      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = rec.main_file_url;
      link.setAttribute('data-plugin-id', rec.id);
      document.head.appendChild(link);
      return true;
    }

    /** 摘掉插件的 CSS。 */
    function removePluginStyle(rec) {
      const link = document.querySelector('link[data-plugin-id="' + rec.id + '"]');
      if (link) link.remove();
    }

    // 绑定删除按钮
    const deleteBtn = document.getElementById('btnDeleteDl');
    if (deleteBtn) {
      deleteBtn.onclick = async () => {
        if (!(await fw.ui.confirm('确定要永久删除该资源吗？此操作不可恢复。', { type: 'danger' })))
          return;

        deleteBtn.disabled = true;
        deleteBtn.textContent = '删除中...';

        const res = await fetch('/api/downloads?id=' + record.id, { method: 'DELETE' });
        if (res.ok) {
          await fw.ui.alert('已删除', { type: 'success' });
          location.href = '/download/';
        } else {
          const d = await res.json();
          fw.ui.alert('删除失败：' + d.error, { type: 'error' });
          deleteBtn.disabled = false;
          deleteBtn.textContent = '删除资源';
        }
      };
    }

    // 标签切换逻辑 (复用 core.js 里的或者自己写个简单的)
    container.querySelectorAll('.wiki-tabs-nav a').forEach((link) => {
      link.onclick = (e) => {
        e.preventDefault();
        const target = link.getAttribute('data-tab');
        container
          .querySelectorAll('.wiki-tabs-nav li')
          .forEach((li) => li.classList.remove('active'));
        link.parentNode.classList.add('active');
        container.querySelectorAll('.wiki-tab-pane').forEach((pane) => {
          pane.classList.toggle('active', pane.getAttribute('data-tab') === target);
        });
      };
    });
  }
})();
