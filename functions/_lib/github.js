// ==============================================================
// functions/_lib/github.js
// GitHub App 认证 + Contents API 封装
// ★ 新增：ConflictError + safeUpdate（乐观锁重试）
// ==============================================================

const OWNER  = 'A-weixiao';
const REPO   = 'facesworld';
const BRANCH = 'main';

// ============================================================
// 冲突异常：GitHub 返回 409 时抛出
// ============================================================
export class ConflictError extends Error {
  constructor(path) {
    super('文件已被他人修改：' + path);
    this.name = 'ConflictError';
    this.path = path;
  }
}

// ============================================================
// GitHub App 认证
// ============================================================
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

// ============================================================
// 基础 API
// ============================================================
export function b64EncodeUnicode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function b64DecodeUnicode(b64) {
  var cleaned = String(b64).replace(/\n/g, '');
  var binary = atob(cleaned);
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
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

// ★ 关键改动：检测 409 抛 ConflictError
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
  // ★ 409 = sha 不匹配（官方），422 = 部分代理/缓存下也会出现
  if (res.status === 409 || res.status === 422) {
    throw new ConflictError(path);
  }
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
  // ★ 409 = sha 不匹配（官方），422 = 部分代理/缓存下也会出现
  if (res.status === 409 || res.status === 422) {
    throw new ConflictError(path);
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error('删除 ' + path + ' 失败：' + res.status + ' ' + text);
  }
  return res.json();
}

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
  // ★ 409 = sha 不匹配（官方），422 = 部分代理/缓存下也会出现
  if (res.status === 409 || res.status === 422) {
    throw new ConflictError(path);
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error('写入 ' + path + ' 失败：' + res.status + ' ' + text);
  }
  return res.json();
}

// ============================================================
// ★ safeUpdate：自动重试的读-改-写
//
//   用法：
//     await safeUpdate(token, 'drafts.json', function(list) {
//       list.push(newItem);
//       return formatJsonArray(list);   // 返回序列化后的字符串
//     }, 'commit message');
//
//   mutator 参数：
//     - 收到的是解析后的 JSON（数组或对象）
//     - 返回序列化后的字符串 → 写回
//     - 返回 null 或 undefined → 视为"无需更新"，跳过
//
//   options：
//     - maxRetries：最大重试次数（默认 3）
//     - defaultEmpty：文件不存在时的默认值（默认 []）
// ============================================================
export async function safeUpdate(token, path, mutator, message, options) {
  options = options || {};
  var maxRetries = options.maxRetries || 3;
  var defaultEmpty = options.defaultEmpty;
  if (defaultEmpty === undefined) defaultEmpty = [];

  for (var attempt = 0; attempt < maxRetries; attempt++) {
    // 1. 一次请求拿 meta（含 sha + content）
    var meta = await getFileMeta(token, path);

    var current;
    if (!meta) {
      current = defaultEmpty;
    } else {
      var raw = null;
      // GitHub 对大文件（>1MB）不返回 content，需要 fallback
      if (typeof meta.content === 'string' && meta.content.length > 0) {
        try { raw = b64DecodeUnicode(meta.content); } catch (e) { raw = null; }
      }
      if (raw === null) {
        raw = await getFileRaw(token, path);
      }
      if (raw === null) {
        current = defaultEmpty;
      } else {
        try {
          current = JSON.parse(raw);
        } catch (e) {
          throw new Error('解析 ' + path + ' 失败：' + e.message);
        }
      }
    }

    // 2. mutator
    var next = await mutator(current);
    if (next === null || next === undefined) {
      return { success: true, skipped: true, value: current };
    }

    var content = typeof next === 'string' ? next : JSON.stringify(next, null, 2) + '\n';

    // 3. 写回
    try {
      await putFile(token, path, content, message, meta ? meta.sha : null);
      return { success: true, value: current, retries: attempt };
    } catch (e) {
      if (e.name === 'ConflictError' && attempt < maxRetries - 1) {
        await new Promise(function(r) { setTimeout(r, 80 + Math.random() * 250); });
        continue;
      }
      throw e;
    }
  }
  throw new Error('并发冲突重试 ' + maxRetries + ' 次后仍失败，请稍后重试');
}