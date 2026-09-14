// ==============================================================
// functions/api/edit-copy.js
// POST /api/edit-copy  body: { path: "/xxx.html" }
// 只有页面作者本人可以调用
// 在 drafts/ 目录下创建副本，副本不写入 drafts.json，
// 因此不会出现在沙盒站列表中。
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

const OWNER       = 'A-weixiao';
const REPO        = 'facesworld';
const BRANCH      = 'main';
const PAGES_FILE  = 'pages.json';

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
      'User-Agent': 'facesworld-editcopy'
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
        'User-Agent': 'facesworld-editcopy'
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
        'User-Agent': 'facesworld-editcopy'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取 ' + path + ' 失败：' + res.status);
  return res.text();
}

async function putFile(token, path, content, message) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path,
    {
      method: 'PUT',
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'facesworld-editcopy'
      },
      body: JSON.stringify({
        message: message,
        content: b64EncodeUnicode(content),
        branch: BRANCH
      })
    }
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error('写入 ' + path + ' 失败：' + res.status + ' ' + text);
  }
  return res.json();
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  let srcPath = (body.path || '').trim().replace(/^\//, '');
  if (!/^[a-zA-Z0-9_\-%:\.]+\.html?$/.test(srcPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 检查 pages.json 里这条记录的作者
    const pagesRaw = await getFileRaw(token, PAGES_FILE);
    if (!pagesRaw) return json({ error: 'pages.json 不存在' }, 500);
    let pages;
    try { pages = JSON.parse(pagesRaw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 格式错误' }, 500);

    var record = null;
    for (var i = 0; i < pages.length; i++) {
      var p = String(pages[i].path || '').replace(/^\//, '');
      if (p === srcPath) { record = pages[i]; break; }
    }
    if (!record) return json({ error: '该页面不在索引中' }, 404);

    var isAuthor =
      (record.authorId != null && record.authorId === user.id) ||
      (record.author === user.username);

    if (!isAuthor) return json({ error: '只有页面作者本人可以编辑' }, 403);

    // 读源文件
    const srcContent = await getFileRaw(token, srcPath);
    if (srcContent === null) return json({ error: '源文件不存在' }, 404);

    // 生成副本路径（不写入 drafts.json，所以沙盒站看不到）
    const timestamp = Date.now();
    const baseName = srcPath.replace(/\.html?$/i, '');
    const draftName = baseName + '-edit-' + timestamp + '.html';
    const draftPath = 'drafts/' + draftName;

    await putFile(
      token,
      draftPath,
      srcContent,
      'Edit copy of ' + srcPath + ' (by ' + user.username + ')'
    );

    return json({ success: true, draftPath: draftPath });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}