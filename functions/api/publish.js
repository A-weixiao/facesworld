// ==============================================================
// functions/api/publish.js
// POST /api/publish   body: { path: "drafts/xxx.html" }
// 把草稿上线为正式页面：
//   1) drafts/xxx.html → /xxx.html
//   2) drafts.json 移除记录
//   3) pages.json 追加记录（保持一行一条）
// 只允许草稿作者本人发布
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';

const OWNER       = 'A-weixiao';
const REPO        = 'facesworld';
const BRANCH      = 'main';
const DRAFTS_FILE = 'drafts.json';
const PAGES_FILE  = 'pages.json';

// ---------- GitHub App 认证 ----------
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
      'User-Agent': 'facesworld-publish'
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
        'User-Agent': 'facesworld-publish'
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

// 读文件内容
async function readFile(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3.raw',
        'User-Agent': 'facesworld-publish'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取 ' + path + ' 失败：' + res.status);
  return res.text();
}

// 读文件元信息（拿到 sha）
async function readFileMeta(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-publish'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取 ' + path + ' 元数据失败：' + res.status);
  return res.json();
}

// 写文件
async function writeFile(token, path, content, message, sha) {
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
        'User-Agent': 'facesworld-publish'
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

// 删文件
async function deleteFile(token, path, message, sha) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path,
    {
      method: 'DELETE',
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'facesworld-publish'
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

function formatDate(d) {
  const pad = function(n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
         ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// ---------- 主入口 ----------
export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const draftPath = (body.path || '').trim();
  if (!draftPath || !/^drafts\/[a-z0-9-]+\.html$/.test(draftPath)) {
    return json({ error: '草稿路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 1) 读 drafts.json，找到记录
    const draftsRaw = await readFile(token, DRAFTS_FILE);
    if (!draftsRaw) return json({ error: 'drafts.json 不存在' }, 500);

    let drafts;
    try { drafts = JSON.parse(draftsRaw); }
    catch (e) { return json({ error: 'drafts.json 格式错误' }, 500); }
    if (!Array.isArray(drafts)) return json({ error: 'drafts.json 格式错误' }, 500);

    const idx = drafts.findIndex(function(d) { return d.path === draftPath; });
    if (idx === -1) return json({ error: '找不到该草稿' }, 404);

    const record = drafts[idx];

    // 2) 权限校验：只能发布自己的
    if (!(record.authorId === user.id ||
          (record.authorId == null && record.author === user.username))) {
      return json({ error: '只能发布自己的草稿' }, 403);
    }

    // 3) 目标路径：/xxx.html
    const fileName   = draftPath.replace(/^drafts\//, '');
    const targetPath = fileName;

    // 4) 检查根目录是否已有同名文件
    const targetExists = await readFileMeta(token, targetPath);
    if (targetExists) {
      return json({ error: '根目录已存在同名文件 ' + targetPath + '，请修改草稿文件名后重试' }, 409);
    }

    // 5) 读草稿内容
    const draftContent = await readFile(token, draftPath);
    if (!draftContent) return json({ error: '草稿文件不存在' }, 404);

    // 6) 写正式文件到根目录
    await writeFile(
      token,
      targetPath,
      draftContent,
      'Publish: ' + targetPath + ' (by ' + user.username + ')'
    );

    // 7) 删草稿文件
    const draftMeta = await readFileMeta(token, draftPath);
    if (draftMeta) {
      await deleteFile(token, draftPath, 'Remove draft: ' + draftPath, draftMeta.sha);
    }

    // 8) 更新 pages.json（保持一行一条）
    const pagesRaw = await readFile(token, PAGES_FILE);
    let pages = [];
    if (pagesRaw) {
      try {
        const parsed = JSON.parse(pagesRaw);
        if (Array.isArray(parsed)) pages = parsed;
      } catch (e) { pages = []; }
    }
    const pagesMeta = await readFileMeta(token, PAGES_FILE);

    const newEntry = {
      path: '/' + targetPath,
      title: record.title,
      tags: record.tags || [],
      author: record.author,
      authorId: record.authorId,
      date: record.date || formatDate(new Date())
    };
    pages.push(newEntry);

    await writeFile(
      token,
      PAGES_FILE,
      formatJsonArray(pages),
      'Add page: ' + targetPath,
      pagesMeta ? pagesMeta.sha : null
    );

    // 9) 更新 drafts.json（移除该记录）
    drafts.splice(idx, 1);
    const draftsMeta = await readFileMeta(token, DRAFTS_FILE);
    await writeFile(
      token,
      DRAFTS_FILE,
      formatJsonArray(drafts),
      'Remove draft entry: ' + draftPath,
      draftsMeta ? draftsMeta.sha : null
    );

    return json({ success: true, path: '/' + targetPath });

  } catch (err) {
    return json({ error: err.message || String(err) }, 500);
  }
}