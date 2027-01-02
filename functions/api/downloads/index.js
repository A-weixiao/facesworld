// GET /api/downloads —— 获取列表
// POST /api/downloads —— 发布新资源
// PUT /api/downloads  —— 更新已有资源（追加日志、替换文件）
import { requireOwner } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, putBinaryFile } from '../../_lib/github.js';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const UPLOAD_DIR = 'download-files';
const VERSION_RE = /^v\d+\.\d+\.\d+$/;

function genId() {
  return 'dl-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
}

// 从 GitHub 匿名拉取纯文本文件内容
async function fetchGithubRaw(owner, repo, filePath) {
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${filePath}`);
    if (!res.ok) return null;
    return await res.text();
  } catch (e) {
    return null;
  }
}

export async function onRequestGet(context) {
  const { env } = context;
  try {
    const res = await env.DB.prepare(
      'SELECT id, name, version, icon, os_support, category, plugin_type, created_at, download_count ' +
        "FROM downloads WHERE parent_id IS NULL AND status = 'approved' ORDER BY created_at DESC",
    ).all();
    return json({ downloads: res.results || [] });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 辅助函数：处理 Base64 文件上传
async function uploadFile(token, base64Str, name) {
  if (!base64Str) return null;
  const m = base64Str.match(/^data:.*?;base64,(.*)$/);
  if (!m) throw new Error('文件格式不正确');
  const b64 = m[1];
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes > MAX_FILE_SIZE) {
    throw new Error('文件超过 10MB 限制，请使用外链');
  }
  const fileName = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const path = `${UPLOAD_DIR}/${fileName}`;
  await putBinaryFile(token, path, b64, `Upload download: ${name}`);
  return '/' + path;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const r = await requireOwner(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const name = String(body.name || '').trim();
  if (!name) return json({ error: '资源名称不能为空' }, 400);

  const version = String(body.version || 'v1.0.0').trim();
  if (!VERSION_RE.test(version)) {
    return json({ error: '版本号格式错误，请使用 v主版本.子版本.修订号（如 v1.0.0）' }, 400);
  }

  try {
    const token = await getInstallationToken(env);
    let mainFileUrl = String(body.main_file_url || '').trim() || null;
    let sourceFileUrl = String(body.source_code_url || '').trim() || null;
    let textIntro = String(body.text_intro || '').trim();
    let textLicense = String(body.text_license || '').trim();
    let textChangelog = String(body.text_changelog || '').trim();
    const repoUrl = String(body.repo_url || '').trim() || null;

    // 如果是 GitHub 仓库模式，自动抓取内容
    if (repoUrl) {
      const match = repoUrl.match(/github\.com\/([^\/]+)\/([^\/]+)/);
      if (match) {
        const owner = match[1];
        const repo = match[2].replace(/\.git$/, '');

        // 并发抓取三个文件（防止超时）
        const [readme, license, changelogFile] = await Promise.all([
          fetchGithubRaw(owner, repo, 'README.md'),
          fetchGithubRaw(owner, repo, 'LICENSE'),
          fetchGithubRaw(owner, repo, 'CHANGELOG.md'),
        ]);

        if (readme) textIntro = readme;
        if (license) textLicense = license;
        if (changelogFile) textChangelog = changelogFile;

        // 如果没有填源码链接，直接用仓库地址
        if (!sourceFileUrl) sourceFileUrl = repoUrl;
      }
    }

    if (body.main_file_data) mainFileUrl = await uploadFile(token, body.main_file_data, name);
    if (body.source_file_data)
      sourceFileUrl = await uploadFile(token, body.source_file_data, name + ' (source)');

    const id = genId();

    // 追加格式：## v1.0.0\n- 初始发布
    if (!textChangelog) textChangelog = `## ${version}\n- 初始版本`;

    await env.DB.prepare(
      'INSERT INTO downloads (id, name, version, icon, os_support, category, plugin_type, target_hook, parent_id, is_official, repo_url, text_intro, text_license, text_changelog, main_file_url, source_code_url, dependencies_json, assets_json, author_id, status, created_at) ' +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
    )
      .bind(
        id,
        name,
        version,
        body.icon || '',
        body.os_support || '',
        body.category || '',
        String(body.plugin_type || 'external'),
        body.target_hook || '',
        body.parent_id || null,
        body.is_official === true ? 1 : body.parent_id ? 0 : 1,
        repoUrl || '',
        textIntro,
        textLicense,
        textChangelog,
        mainFileUrl,
        sourceFileUrl,
        JSON.stringify(body.dependencies || []),
        JSON.stringify(body.assets || []),
        user.id,
        Date.now(),
      )
      .run();

    return json({ success: true, id: id });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

export async function onRequestPut(context) {
  const { request, env } = context;
  const r = await requireOwner(request, env);
  if (r.error) return r.error;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const id = String(body.id || '');
  if (!id) return json({ error: '缺少资源 ID' }, 400);

  const newVersion = String(body.version || '').trim();
  if (!VERSION_RE.test(newVersion)) {
    return json({ error: '版本号格式错误，请使用 v主版本.子版本.修订号' }, 400);
  }

  try {
    const token = await getInstallationToken(env);
    const oldRecord = await env.DB.prepare(
      'SELECT version, text_changelog, main_file_url FROM downloads WHERE id = ?',
    )
      .bind(id)
      .first();
    if (!oldRecord) return json({ error: '资源不存在' }, 404);

    let mainFileUrl = oldRecord.main_file_url;
    if (body.main_file_data) {
      mainFileUrl = await uploadFile(token, body.main_file_data, 'update-' + id);
    }

    // 追加更新日志，新的在上面
    const oldLog = String(oldRecord.text_changelog || '').trim();
    const newEntry = `## ${newVersion}\n- ${String(body.update_note || '常规更新').trim()}\n\n`;
    const finalLog = newEntry + oldLog;

    await env.DB.prepare(
      'UPDATE downloads SET version = ?, main_file_url = ?, text_changelog = ? WHERE id = ?',
    )
      .bind(newVersion, mainFileUrl, finalLog, id)
      .run();

    return json({ success: true });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  // 暂时仅限站长删除。如果后续开放，可改为 requireLogin 并在下面校验原作者。
  const r = await requireOwner(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const url = new URL(request.url);
  const id = url.searchParams.get('id');

  if (!id) return json({ error: '缺少资源 ID' }, 400);

  try {
    const record = await env.DB.prepare('SELECT author_id FROM downloads WHERE id = ?')
      .bind(id)
      .first();
    if (!record) return json({ error: '资源不存在' }, 404);

    // 权限校验：站长或原作者
    if (user.id !== record.author_id && !user.is_owner) {
      return json({ error: '只有原作者或站长可以删除' }, 403);
    }

    // 删除该资源，同时删除所有依附于它的子扩展，以及清空用户启用记录
    await env.DB.batch([
      env.DB.prepare('DELETE FROM downloads WHERE parent_id = ?').bind(id),
      env.DB.prepare('DELETE FROM downloads WHERE id = ?').bind(id),
      env.DB.prepare('DELETE FROM user_plugins WHERE download_id = ?').bind(id),
    ]);

    return json({ success: true });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
