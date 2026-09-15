// ==============================================================
// functions/api/add-coauthor.js
// POST /api/add-coauthor   body: { path: "/xxx.html", username: "xxx" }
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
      'User-Agent': 'facesworld-coauthor'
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
        'User-Agent': 'facesworld-coauthor'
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
        'User-Agent': 'facesworld-coauthor'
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
        'User-Agent': 'facesworld-coauthor'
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
        'User-Agent': 'facesworld-coauthor'
      },
      body: JSON.stringify(body)
    }
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error('写入失败：' + res.status + ' ' + text);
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

  const pagePath  = (body.path || '').trim().replace(/^\//, '');
  const coUsername = (body.username || '').trim();

  if (!pagePath || !coUsername) return json({ error: '参数不完整' }, 400);
  if (!/^[a-zA-Z0-9_\-%:\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(coUsername)) {
    return json({ error: '用户名格式不正确' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    const raw = await getFileRaw(token, PAGES_FILE);
    if (!raw) return json({ error: 'pages.json 不存在' }, 500);

    let pages;
    try { pages = JSON.parse(raw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 格式错误' }, 500);

    var idx = -1;
    for (var i = 0; i < pages.length; i++) {
      if (String(pages[i].path || '').replace(/^\//, '') === pagePath) {
        idx = i; break;
      }
    }
    if (idx === -1) return json({ error: '找不到该页面' }, 404);

    var record = pages[idx];

    // ★ 只允许原作者操作
    var isOwner =
      (record.authorId != null && record.authorId === user.id) ||
      (record.author === user.username);
    if (!isOwner) return json({ error: '只有原作者可以添加共同创作者' }, 403);

    // 目标用户是否存在
    var target = await env.DB.prepare(
      'SELECT id, username FROM users WHERE username = ?'
    ).bind(coUsername).first();
    if (!target) return json({ error: '用户 ' + coUsername + ' 不存在' }, 404);

    // 不能加自己
    if (target.id === user.id) {
      return json({ error: '不能把自己添加为共同创作者' }, 400);
    }

    // 初始化数组
    if (!Array.isArray(record.coAuthors)) record.coAuthors = [];

    // 已经存在
    if (record.coAuthors.indexOf(coUsername) !== -1) {
      return json({ error: '该用户已是共同创作者' }, 409);
    }

    record.coAuthors.push(coUsername);

    var meta = await getFileMeta(token, PAGES_FILE);
    await putFile(
      token,
      PAGES_FILE,
      formatJsonArray(pages),
      'Add co-author ' + coUsername + ' to ' + pagePath,
      meta ? meta.sha : null
    );

    return json({ success: true, coAuthors: record.coAuthors });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}