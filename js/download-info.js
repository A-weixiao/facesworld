(function() {
  'use strict';

  const url = new URL(location.href);
  const id = url.searchParams.get('id');
  const container = document.getElementById('dlContent');

  if (!id) {
    container.innerHTML = '<div class="page-title">错误</div><p>缺少资源 ID。</p>';
    return;
  }

  // 获取详情
  fetch('/api/downloads/info?id=' + id)
    .then(r => r.json())
    .then(data => {
      if (data.error) throw new Error(data.error);
      render(data.record);
    })
    .catch(e => {
      container.innerHTML = '<div class="page-title">加载失败</div><p>' + fw.esc(e.message) + '</p>';
    });

  function render(record) {
    const isExt = !!record.parent_id;
    const typeLabel = isExt ? (record.is_official ? '官方扩展' : '第三方扩展') : '主资源';
    const iconHtml = record.icon ? (record.icon.startsWith('http') || record.icon.startsWith('/') ? `<img src="${fw.esc(record.icon)}" style="width:64px;height:64px;border-radius:8px;">` : `<span style="font-size:48px;">${record.icon}</span>`) : '';

    // 依赖列表 HTML
    let depsHtml = '';
    if (record.dependencies && record.dependencies.length > 0) {
      depsHtml = '<div style="margin-top: 15px; background: var(--bg-card); padding: 10px 15px; border-radius: 4px; font-size: 0.9rem;">';
      depsHtml += '<strong style="color: var(--text-primary);">依赖要求：</strong><ul style="margin: 5px 0 0 20px; padding: 0;">';
      record.dependencies.forEach(d => {
        const color = d.type === 'required' ? '#e05050' : '#888';
        const label = d.type === 'required' ? '必须' : '可选';
        let extra = d.impact ? ` - ${d.impact}` : '';
        depsHtml += `<li style="color: ${color};">[${label}] ${d.name}${extra}</li>`;
      });
      depsHtml += '</ul></div>';
    }

    // 主按钮 HTML
    let btnHtml = '';
    if (record.plugin_type === 'internal') {
      // 站内插件：启用/禁用按钮
      btnHtml = `<button type="button" class="ui-modal-btn primary" id="btnTogglePlugin" data-id="${record.id}">启用插件</button>`;
    } else {
      // 外部资源：下载按钮
      let downloadUrl = record.main_file_url || record.source_code_url;
      if (downloadUrl) {
        btnHtml = `<a href="${fw.esc(downloadUrl)}" target="_blank" class="ui-modal-btn primary" style="text-decoration:none; display:inline-block;">下载本资源</a>`;
      } else {
        btnHtml = `<span style="color:var(--text-muted);">暂无可用的下载文件</span>`;
      }
    }

    // 顶部结构
    let html = `
      <div style="display:flex; align-items:flex-start; gap:20px; margin-bottom: 20px;">
        <div>${iconHtml}</div>
        <div style="flex:1;">
          <h1 style="margin:0; font-size:1.8rem;">${fw.esc(record.name)} <span style="font-size:1rem;color:var(--text-muted);font-weight:normal;">${fw.esc(record.version)}</span></h1>
          <div style="color:var(--text-muted); font-size:0.9rem; margin-top:5px;">${fw.esc(record.os_support || '全平台适用')}</div>
          ${isExt ? `<div style="color:#e05050; font-size:0.9rem; margin-top:5px;">这是${typeLabel}，需要配合主包使用。</div>` : ''}
          <div style="margin-top:15px; display:flex; gap:10px;">${btnHtml}</div>
          ${depsHtml}
        </div>
      </div>
      <hr class="hr-divider">
    `;

    // Tabs
    const tabs = [
      { id: 'intro', name: '介绍', content: record.text_intro },
      { id: 'license', name: '许可证', content: record.text_license },
      { id: 'log', name: '更新日志', content: record.text_changelog },
      { id: 'source', name: '源代码', content: record.source_code_url ? `<a href="${fw.esc(record.source_code_url)}" target="_blank">${fw.esc(record.source_code_url)}</a>` : '未提供' }
    ];

    // 如果是主包，且有附属包，加一个 Tab
    if (!isExt && record.extensions && record.extensions.length > 0) {
      let extHtml = '<ul style="padding-left:20px;">';
      record.extensions.forEach(e => {
        let tag = e.is_official ? '<span style="color:#50c878;">[官方]</span>' : '<span style="color:#7aa0c8;">[第三方]</span>';
        extHtml += `<li>${tag} <a href="/download/info.html?id=${e.id}">${fw.esc(e.name)}</a></li>`;
      });
      extHtml += '</ul>';
      tabs.push({ id: 'exts', name: `附属包 (${record.extensions.length})`, content: extHtml });
    }

    html += '<div class="wiki-tabs"><ul class="wiki-tabs-nav">';
    tabs.forEach((t, i) => {
      html += `<li class="${i===0?'active':''}"><a href="#" data-tab="${t.id}">${t.name}</a></li>`;
    });
    html += '</ul><div class="wiki-tabs-content">';
    tabs.forEach((t, i) => {
      let content = t.content || '';
      if (t.id === 'intro' || t.id === 'log') {
        content = window.fw.renderMarkdown(content);
      }
      html += `<div class="wiki-tab-pane ${i===0?'active':''}" data-tab="${t.id}">${content}</div>`;
    });
    html += '</div></div>';

    container.innerHTML = html;

    const updateBtn = document.getElementById('btnUpdateDl');
    if (updateBtn) {
      updateBtn.onclick = async () => {
        // 极简版：用 prompt 获取版本和更新说明，用原生 input 选文件
        const newVer = await window.fw.ui.prompt('请输入新版本号（如 v1.1.0）:', { defaultValue: record.version });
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
            base64 = await new Promise(r => {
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
              main_file_data: base64
            })
          });
          const data = await res.json();
          
          if (res.ok) {
            window.fw.ui.alert('更新成功', {type: 'success'}).then(() => location.reload());
          } else {
            window.fw.ui.alert(data.error, {type: 'error'});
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

    let updateBtnHtml = '';
    if (isOwner) {
      updateBtnHtml = `<button type="button" class="acc-btn" id="btnUpdateDl" style="margin-left:10px;">更新资源</button>`;
    }

    // 把它拼接到 btnHtml 后面
    html = `... <div style="margin-top:15px; display:flex; gap:10px;">${btnHtml}${updateBtnHtml}</div> ...`

    // 绑定插件启用按钮
    const toggleBtn = document.getElementById('btnTogglePlugin');
    if (toggleBtn) {
      // 这里暂时省略查询初始状态的代码，直接绑定点击事件
      toggleBtn.onclick = async () => {
        toggleBtn.disabled = true;
        const res = await fetch('/api/downloads/enable', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ download_id: record.id, action: 'enable' })
        });
        if (res.ok) {
          location.reload(); // 刷新页面加载插件
        } else {
          fw.ui.alert('操作失败', {type:'error'});
          toggleBtn.disabled = false;
        }
      };
    }

    // 标签切换逻辑 (复用 core.js 里的或者自己写个简单的)
    container.querySelectorAll('.wiki-tabs-nav a').forEach(link => {
      link.onclick = (e) => {
        e.preventDefault();
        const target = link.getAttribute('data-tab');
        container.querySelectorAll('.wiki-tabs-nav li').forEach(li => li.classList.remove('active'));
        link.parentNode.classList.add('active');
        container.querySelectorAll('.wiki-tab-pane').forEach(pane => {
          pane.classList.toggle('active', pane.getAttribute('data-tab') === target);
        });
      };
    });
  }
})();