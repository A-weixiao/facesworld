// ==============================================================
// functions/api/delete-page.js
// POST /api/delete-page   body: { path: "/xxx.html" }
//
// 行为：不是真删，而是"移到旧页面区"
//   start.html         → old-start.html
//   trimmed-start.html → old-start.html
// pages.json 里对应记录的 path 同步更新
//
// 只有页面原作者可以调用
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';

const OWNER      = 'A-weixiao';
const REPO       = 'facesworld';
const BRANCH     = 'main';
const PAGES_FILE = 'pages.json';

async function createJwt(appId, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = { iat: now - 60, exp: now + 540, iss: appId };
  const enc = new TextEncoder();
  const headerB64 = base64url(enc.encode(JSON.stringify(header)));
  const payloadB64 = base64url(enc.encode(JSON.stringify(payload)));
  const data = headerB64 + '.' + payloadB64;
  const key = await importPrivateKey(privateKeyPem);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(data));
  return data + '.' + base64url(new Uint8Array(sig));
}

async function importPrivateKey(pem) {
  const cleaned = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return crypto.subtle.importKey(
    'pkcs8',
    bytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

function base64url(bytes) {
  let str = '';
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getInstallationToken(env) {
  const jwt = await createJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY);
  const instRes = await fetch('https://api.github.com/app/installations', {
    headers: {
      'Authorization': 'Bearer ' + jwt,
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'facesworld-archive'
    }
  });
  if (!instRes.ok) throw new Error('获取 installations 失败：' + instRes.status);
  const installations = await instRes.json();
  if (!installations.length) throw new Error('GitHub App 未安装到任何仓库');
  const installationId = installations[0].id;

  const tokenRes = await fetch(
    'https://api.github.com/app/installations/' + installationId + '/access_tokens',
    {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + jwt,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-archive'
      }
    }
  );
  if (!tokenRes.ok) throw new Error('获取 access token 失败：' + tokenRes.status);
  const tokenData = await tokenRes.json();
  return tokenData.token;
}

function b64EncodeUnicode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

async function getFileRaw(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3.raw',
        'User-Agent': 'facesworld-archive'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取 ' + path + ' 失败：' + res.status);
  return res.text();
}

async function getFileMeta(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-archive'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取元数据失败：' + res.status);
  return res.json();
}

async function putFile(token, path, content, message, sha) {
  const body = {
    message: message,
    content: b64EncodeUnicode(content),
    branch: BRANCH
  };
  if (sha) body.sha = sha;
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path,
    {
      method: 'PUT',
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'facesworld-archive'
      },
      body: JSON.stringify(body)
    }
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error('写入 ' + path + ' 失败：' + res.status + ' ' + text);
  }
  return res.json();
}

async function deleteFile(token, path, message, sha) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path,
    {
      method: 'DELETE',
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'facesworld-archive'
      },
      body: JSON.stringify({ message: message, sha: sha, branch: BRANCH })
    }
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error('删除 ' + path + ' 失败：' + res.status + ' ' + text);
  }
  return res.json();
}

// ---------- 计算"旧页面"目标路径 ----------
// start.html         → old-start.html
// trimmed-start.html → old-start.html
// old-start.html     → 返回 null（已在旧页面区）
function computeOldPath(srcPath) {
  var slashIdx = srcPath.lastIndexOf('/');
  var dir  = slashIdx >= 0 ? srcPath.slice(0, slashIdx + 1) : '';
  var name = slashIdx >= 0 ? srcPath.slice(slashIdx + 1) : srcPath;

  var m = name.match(/^(.+)\.(html?)$/i);
  if (!m) return null;
  var baseName = m[1];
  var ext = '.' + m[2];

  if (/^old-/.test(baseName)) {
    return null; // 已经在旧页面区
  }
  if (/^trimmed-/.test(baseName)) {
    baseName = 'old-' + baseName.slice('trimmed-'.length);
  } else {
    baseName = 'old-' + baseName;
  }
  return dir + baseName + ext;
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const pagePath = (body.path || '').trim().replace(/^\//, '');
  if (!pagePath || !/^[a-zA-Z0-9_\-%:\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  // 计算目标路径
  const targetPath = computeOldPath(pagePath);
  if (!targetPath) {
    return json({ error: '该页面已在旧页面区，或路径格式不支持' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 1) 读 pages.json
    const pagesRaw = await getFileRaw(token, PAGES_FILE);
    if (!pagesRaw) return json({ error: 'pages.json 不存在' }, 500);
    let pages;
    try { pages = JSON.parse(pagesRaw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 格式错误' }, 500);

    // 2) 找记录
    var idx = -1;
    for (var i = 0; i < pages.length; i++) {
      if (String(pages[i].path || '').replace(/^\//, '') === pagePath) {
        idx = i; break;
      }
    }
    if (idx === -1) return json({ error: '找不到该页面记录' }, 404);

    var record = pages[idx];

    // 3) 权限校验：只允许原作者
    var isOwner =
      (record.authorId != null && record.authorId === user.id) ||
      (record.author === user.username);
    if (!isOwner) return json({ error: '只有原作者可以移动此页面' }, 403);

    // 4) 检查目标文件是否已存在
    const targetMeta = await getFileMeta(token, targetPath);
    if (targetMeta) {
      return json({ error: '目标文件 ' + targetPath + ' 已存在，无法覆盖' }, 409);
    }

    // 5) 读源文件
    const srcMeta = await getFileMeta(token, pagePath);
    if (!srcMeta) return json({ error: '源文件不存在' }, 404);
    const srcContent = await getFileRaw(token, pagePath);

    // 6) 写入目标文件
    await putFile(
      token,
      targetPath,
      srcContent,
      'Archive: ' + pagePath + ' → ' + targetPath + ' (by ' + user.username + ')'
    );

    // 7) 删除源文件
    await deleteFile(
      token,
      pagePath,
      'Archive: remove source ' + pagePath,
      srcMeta.sha
    );

    // 8) 更新 pages.json 里这条记录的 path 和 tags
    record.path = '/' + targetPath;

    // ★ 自动添加"旧页面"标签
    if (!Array.isArray(record.tags)) record.tags = [];
    if (record.tags.indexOf('旧页面') === -1) {
      record.tags.push('旧页面');
    }

    const pagesMeta = await getFileMeta(token, PAGES_FILE);
    await putFile(
      token,
      PAGES_FILE,
      formatJsonArray(pages),
      'Archive entry: ' + pagePath + ' → ' + targetPath,
      pagesMeta ? pagesMeta.sha : null
    );

    return json({
      success: true,
      from: pagePath,
      to: targetPath
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}