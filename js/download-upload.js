(function () {
  'use strict';

  const modeGithub = document.getElementById('modeGithub');
  const modeManual = document.getElementById('modeManual');
  const modeSelector = document.getElementById('modeSelector');
  const uploadForm = document.getElementById('uploadForm');
  const formGithub = document.getElementById('formGithub');
  const formManual = document.getElementById('formManual');
  const btnBack = document.getElementById('btnBack');

  // 切换模式
  modeGithub.onclick = () => {
    modeSelector.hidden = true;
    uploadForm.hidden = false;
    formGithub.hidden = false;
    renderGithubForm();
  };
  modeManual.onclick = () => {
    modeSelector.hidden = true;
    uploadForm.hidden = false;
    formManual.hidden = false;
    renderManualForm();
  };
  btnBack.onclick = () => {
    modeSelector.hidden = false;
    uploadForm.hidden = true;
    formGithub.hidden = true;
    formManual.hidden = true;
    formManual.innerHTML = '';
  };

  // 渲染手动模式表单
  function renderManualForm() {
    formManual.innerHTML = `
      <div style="margin-bottom: 20px; font-size: 0.9rem; color: var(--text-muted); line-height: 1.6; background: var(--bg-card); padding: 12px; border-radius: 4px;">
        发布前请务必阅读 <a href="/download/faq.html" target="_blank" style="color: var(--text-link); text-decoration: underline;">《发布规范与常见问题》</a>，以免上传失败。<br>
        <strong style="color: #e05050;">合规提示：</strong>请确保您上传的软件、源代码或插件拥有合法的分发权利，且未违反其原始开源许可证（如 GPL、MIT）。因违规分发引发的侵权纠纷，由上传者自行承担全部法律责任。
      </div>

      <div class="settings-section">
        <div class="settings-section-title">基础信息</div>
        <div class="settings-row"><label class="settings-row-label">资源名称 *</label><input type="text" id="dlName" class="ui-modal-input"></div>
        <div class="settings-row">
          <label class="settings-row-label">版本 *</label>
          <input type="text" id="dlVersion" class="ui-modal-input" value="v1.0.0" pattern="^v\d+\.\d+\.\d+$" title="格式如 v1.0.0">
        </div>
        <div class="settings-row"><label class="settings-row-label">分类</label><input type="text" id="dlCategory" class="ui-modal-input" placeholder="如：工具、文档"></div>
        <div class="settings-row"><label class="settings-row-label">适用系统</label><input type="text" id="dlOs" class="ui-modal-input" placeholder="如：Windows 10+"></div>
        <div class="settings-row"><label class="settings-row-label">图标 (Emoji/URL)</label><input type="text" id="dlIcon" class="ui-modal-input" placeholder="如：📦 或 /local--files/icon.png"></div>
        <div class="settings-row"><label class="settings-row-label">类型</label>
          <select id="dlType" class="settings-select">
            <option value="external">外部插件 (普通下载)</option>
            <option value="internal">站内插件 (目前仅支持 CSS)</option>
          </select>
        </div>
      </div>

      <div class="settings-section">
        <div class="settings-section-title">依赖管理</div>
        <div id="dependenciesList"></div>
        <button type="button" class="acc-btn" id="btnAddDep" style="margin-top: 10px;">+ 添加依赖</button>
      </div>

      <div class="settings-section">
        <div class="settings-section-title">内容详情</div>
        <div class="settings-row"><label class="settings-row-label">介绍 (Markdown)</label><textarea id="dlIntro" class="ui-modal-input" rows="4"></textarea></div>
        <div class="settings-row"><label class="settings-row-label">许可证</label><input type="text" id="dlLicense" class="ui-modal-input" value="MIT"></div>
        <div class="settings-row"><label class="settings-row-label">更新日志 (Markdown)</label><textarea id="dlLog" class="ui-modal-input" rows="4"></textarea></div>
      </div>

      <div class="settings-section">
        <div class="settings-section-title">文件上传 (单文件最大 10MB)</div>
        <div class="settings-row"><label class="settings-row-label">下载本体 (选填)</label><input type="file" id="dlMainFile"></div>
        <div class="settings-row"><label class="settings-row-label">源代码 (必填，传文件或填 URL)</label>
          <input type="text" id="dlSourceUrl" class="ui-modal-input" placeholder="源码仓库 URL" style="margin-bottom:5px;">
          <input type="file" id="dlSourceFile" accept=".zip,.tar.gz,.tgz,.7z,.rar,.txt,.md,.html,.css,.js,.ts,.json,.py,.go,.c,.cpp,.h,.java,.rs">
        </div>
      </div>

      <div class="settings-section">
        <button type="button" class="ui-modal-btn primary" id="btnSubmit">发布资源</button>
      </div>`;

    bindFormEvents();
  }

  function bindFormEvents() {
    const depsList = document.getElementById('dependenciesList');

    // 添加依赖
    document.getElementById('btnAddDep').onclick = () => {
      const row = document.createElement('div');
      row.className = 'dep-row';
      row.style = 'display:flex; gap:10px; margin-bottom:10px; align-items:center;';
      row.innerHTML = `
        <input type="text" class="dep-search ui-modal-input" placeholder="搜索站内资源...">
        <select class="dep-type settings-select">
          <option value="required">必须</option>
          <option value="optional">可选</option>
        </select>
        <input type="text" class="dep-impact ui-modal-input" placeholder="可选时填写影响" hidden>
        <button type="button" class="acc-btn danger btn-del">删除</button>`;

      // 搜索逻辑
      const searchInput = row.querySelector('.dep-search');
      searchInput.addEventListener('input', async (e) => {
        const q = e.target.value.trim();
        if (!q) return;
        const r = await fetch('/api/downloads/search?q=' + encodeURIComponent(q));
        const data = await r.json();
        if (data.results && data.results.length > 0) {
          // 简单粗暴地填入第一个匹配项的名称
          searchInput.value = data.results[0].name;
        }
      });

      // 类型切换
      const typeSelect = row.querySelector('.dep-type');
      const impactInput = row.querySelector('.dep-impact');
      typeSelect.onchange = () => {
        impactInput.hidden = typeSelect.value !== 'optional';
      };

      row.querySelector('.btn-del').onclick = () => row.remove();
      depsList.appendChild(row);
    };

    // 提交
    document.getElementById('btnSubmit').onclick = async () => {
      const name = document.getElementById('dlName').value.trim();
      if (!name) return fw.ui.alert('请填写资源名称', { type: 'warn' });

      const sourceUrl = document.getElementById('dlSourceUrl').value.trim();
      const sourceFile = document.getElementById('dlSourceFile').files[0];
      if (!sourceUrl && !sourceFile) {
        return fw.ui.alert('源代码必填。请提供 URL 或上传源码包。', { type: 'warn' });
      }
      if (sourceFile) {
        const validExts =
          /\.(zip|tar\.gz|tgz|7z|rar|txt|md|html|css|js|ts|json|py|go|c|cpp|h|java|rs)$/i;
        if (!validExts.test(sourceFile.name)) {
          return fw.ui.alert('源代码必须是源码文本或常见压缩包格式（zip/tar.gz/7z 等）。', {
            type: 'error',
          });
        }
      }

      // 收集依赖
      const deps = [];
      document.querySelectorAll('.dep-row').forEach((row) => {
        const depName = row.querySelector('.dep-search').value.trim();
        if (depName) {
          deps.push({
            name: depName,
            type: row.querySelector('.dep-type').value,
            impact: row.querySelector('.dep-impact').value.trim(),
          });
        }
      });

      // 处理文件转 Base64
      async function readFile(file) {
        if (!file) return null;
        if (file.size > 10 * 1024 * 1024) throw new Error('文件超过 10MB');
        return new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(file);
        });
      }
      const repoUrl = document.getElementById('ghRepoUrl').value;
      const btn = document.getElementById('btnSubmit');
      btn.disabled = true;
      btn.textContent = '验证仓库中...';

      const res = await fetch('/api/downloads/parse-github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo_url: repoUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.missing) {
          fw.ui.alert('仓库缺少：\n' + data.missing.join('\n') + '\n\n请添加后再试。', {
            type: 'error',
          });
        } else {
          fw.ui.alert(data.error, { type: 'error' });
        }
        btn.disabled = false;
        return;
      }

      // 验证通过，继续提交表单 (把 repoUrl 传给 /api/downloads)
      btn.disabled = true;
      btn.textContent = '提交中...';

      try {
        const mainFile = document.getElementById('dlMainFile').files[0];
        const payload = {
          name: name,
          version: document.getElementById('dlVersion').value,
          category: document.getElementById('dlCategory').value,
          os_support: document.getElementById('dlOs').value,
          icon: document.getElementById('dlIcon').value,
          plugin_type: document.getElementById('dlType').value,
          text_intro: document.getElementById('dlIntro').value,
          text_license: document.getElementById('dlLicense').value,
          text_changelog: document.getElementById('dlLog').value,
          source_code_url: sourceUrl,
          dependencies: deps,
          main_file_data: await readFile(mainFile),
          source_file_data: await readFile(sourceFile),
        };

        const res = await fetch('/api/downloads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (res.ok) {
          await fw.ui.alert('发布成功！资源已提交审核，请等待管理员或站长处理。', {
            type: 'success',
          });
          location.href = '/download/'; // 跳回下载中心主页
        } else {
          throw new Error(data.error || '发布失败');
        }
      } catch (e) {
        fw.ui.alert(e.message, { type: 'error' });
      } finally {
        btn.disabled = false;
        btn.textContent = '发布资源';
      }
    };
  }

  function renderGithubForm() {
    formGithub.innerHTML = `
      <div style="margin-bottom: 20px; font-size: 0.9rem; color: var(--text-muted); line-height: 1.6; background: var(--bg-card); padding: 12px; border-radius: 4px;">
        使用 GitHub 模式会自动读取仓库的 <code>README.md</code>（介绍）、<code>LICENSE</code>（许可证）和 <code>CHANGELOG.md</code>（更新日志），无需手动填写。
      </div>

      <div class="settings-section">
        <div class="settings-section-title">仓库关联</div>
        <div class="settings-row" style="display:flex; gap: 10px;">
          <label class="settings-row-label" style="flex-shrink:0;">GitHub URL *</label>
          <input type="text" id="ghRepoUrl" class="ui-modal-input" placeholder="https://github.com/owner/repo" style="flex:1;">
          <button type="button" class="acc-btn primary" id="btnValidateRepo">验证仓库</button>
        </div>
        <div id="ghError" class="auth-error" style="margin-top: 5px;"></div>
      </div>

      <div id="ghExtraFields" hidden>
        <div class="settings-section">
          <div class="settings-section-title">基础信息</div>
          <div class="settings-row"><label class="settings-row-label">资源名称 *</label><input type="text" id="ghName" class="ui-modal-input"></div>
          <div class="settings-row">
            <label class="settings-row-label">版本 *</label>
            <input type="text" id="ghVersion" class="ui-modal-input" value="v1.0.0" pattern="^v\\d+\\.\\d+\\.\\d+$" title="格式如 v1.0.0">
          </div>
          <div class="settings-row"><label class="settings-row-label">分类</label><input type="text" id="ghCategory" class="ui-modal-input" placeholder="如：工具、文档"></div>
          <div class="settings-row"><label class="settings-row-label">适用系统</label><input type="text" id="ghOs" class="ui-modal-input" placeholder="如：Windows 10+"></div>
          <div class="settings-row"><label class="settings-row-label">图标 (Emoji/URL)</label><input type="text" id="ghIcon" class="ui-modal-input" placeholder="如：📦"></div>
          <div class="settings-row"><label class="settings-row-label">类型</label>
            <select id="ghType" class="settings-select">
              <option value="external">外部插件 (普通下载)</option>
              <option value="internal">站内插件 (目前仅支持 CSS)</option>
            </select>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">附加文件 (选填)</div>
          <div class="settings-row"><label class="settings-row-label">下载本体</label><input type="file" id="ghMainFile"></div>
          <div class="settings-row"><label class="settings-row-label">说明</label><span style="font-size:0.85rem;color:var(--text-muted);">如果不传文件，用户将直接跳转到 GitHub 仓库下载。</span></div>
        </div>

        <div class="settings-section">
          <button type="button" class="ui-modal-btn primary" id="btnSubmitGithub">提交资源</button>
        </div>
      </div>
    `;

    bindGithubEvents();
  }

  function bindGithubEvents() {
    const btnValidate = document.getElementById('btnValidateRepo');
    const repoInput = document.getElementById('ghRepoUrl');
    const errorEl = document.getElementById('ghError');
    const extraFields = document.getElementById('ghExtraFields');

    btnValidate.onclick = async () => {
      const repoUrl = repoInput.value.trim();
      if (!repoUrl) return fw.ui.alert('请输入 GitHub 仓库地址', { type: 'warn' });

      btnValidate.disabled = true;
      btnValidate.textContent = '验证中...';
      errorEl.textContent = '';

      try {
        const res = await fetch('/api/downloads/parse-github', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ repo_url: repoUrl }),
        });
        const data = await res.json();

        if (!res.ok) {
          if (data.missing) {
            errorEl.textContent = '仓库缺少必要文件：' + data.missing.join('、');
          } else {
            errorEl.textContent = data.error || '验证失败';
          }
          extraFields.hidden = true;
        } else {
          // 验证成功，显示后续字段
          extraFields.hidden = false;
          // 自动填一下名字
          if (!document.getElementById('ghName').value && data.repo) {
            document.getElementById('ghName').value = data.repo;
          }
          fw.ui.alert('验证通过！请补全基础信息并提交。', { type: 'success' });
        }
      } catch (e) {
        errorEl.textContent = '网络错误：' + e.message;
      } finally {
        btnValidate.disabled = false;
        btnValidate.textContent = '验证仓库';
      }
    };

    const btnSubmit = document.getElementById('btnSubmitGithub');
    btnSubmit.onclick = async () => {
      const repoUrl = repoInput.value.trim();
      const name = document.getElementById('ghName').value.trim();
      if (!name) return fw.ui.alert('请填写资源名称', { type: 'warn' });

      btnSubmit.disabled = true;
      btnSubmit.textContent = '提交中...';

      try {
        // 读取文件
        const mainFile = document.getElementById('ghMainFile').files[0];
        let base64 = null;
        if (mainFile) {
          if (mainFile.size > 10 * 1024 * 1024) throw new Error('文件超过 10MB');
          base64 = await new Promise((r) => {
            const reader = new FileReader();
            reader.onload = () => r(reader.result);
            reader.readAsDataURL(mainFile);
          });
        }

        const payload = {
          name: name,
          version: document.getElementById('ghVersion').value,
          category: document.getElementById('ghCategory').value,
          os_support: document.getElementById('ghOs').value,
          icon: document.getElementById('ghIcon').value,
          plugin_type: document.getElementById('ghType').value,
          repo_url: repoUrl,
          main_file_data: base64,
          // 注意：这里不需要传 intro, license, changelog，后端会自动抓
        };

        const res = await fetch('/api/downloads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (res.ok) {
          await fw.ui.alert('发布成功！资源已提交审核。', { type: 'success' });
          location.href = '/download/';
        } else {
          throw new Error(data.error || '发布失败');
        }
      } catch (e) {
        fw.ui.alert(e.message, { type: 'error' });
      } finally {
        btnSubmit.disabled = false;
        btnSubmit.textContent = '提交资源';
      }
    };
  }
})();
