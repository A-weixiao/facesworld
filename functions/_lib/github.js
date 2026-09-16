// ==============================================================
// functions/_lib/github.js
// GitHub App 认证 + Contents API 封装（7 个 API 文件共用）
// ==============================================================

const OWNER  = 'A-weixiao';
const REPO   = 'facesworld';
const BRANCH = 'main';

// ★ 内存缓存 installation token（55 分钟，留 5 分钟余量）
let _cachedToken = null;
let _cachedExpiry = 0;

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

export async function getInstallationToken(env) {
  const now = Date.now();
  if (_cachedToken && _cachedExpiry > now + 60000) {
    return _cachedToken;
  }

  const jwt = await createJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY);
  const instRes = await fetch('https://api.github.com/app/installations', {
    headers: {
      'Authorization': 'Bearer ' + jwt,
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'facesworld-site'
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
        'User-Agent': 'facesworld-site'
      }
    }
  );
  if (!tokenRes.ok) throw new Error('获取 access token 失败：' + tokenRes.status);
  const tokenData = await tokenRes.json();

  _cachedToken = tokenData.token;
  _cachedExpiry = now + 55 * 60 * 1000;
  return _cachedToken;
}

export function b64EncodeUnicode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export async function getFileRaw(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3.raw',
        'User-Agent': 'facesworld-site'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取 ' + path + ' 失败：' + res.status);
  return res.text();
}

export async function getFileMeta(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-site'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取 ' + path + ' 元数据失败：' + res.status);
  return res.json();
}

export async function putFile(token, path, content, message, sha) {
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
        'User-Agent': 'facesworld-site'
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

export async function deleteFile(token, path, message, sha) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path,
    {
      method: 'DELETE',
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'facesworld-site'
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

// ==============================================================
// 写二进制文件（内容已经是 base64 字符串，不经过 UTF-8 编码）
// GitHub Contents API 的 content 字段本身就要求 base64，所以直接用
// ==============================================================
export async function putBinaryFile(token, path, base64Content, message, sha) {
  const body = {
    message: message,
    content: base64Content,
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
        'User-Agent': 'facesworld-site'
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