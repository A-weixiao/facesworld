// GitHub App 认证 + Contents API 封装
// 409 / 422 分开处理：422 只在明确提到 sha 冲突时才算 ConflictError

const OWNER  = 'A-weixiao';
const REPO   = 'facesworld';
const BRANCH = 'main';

export class ConflictError extends Error {
  constructor(path) {
    super('文件已被他人修改：' + path);
    this.name = 'ConflictError';
    this.path = path;
  }
}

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

export function b64EncodeUnicode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function b64DecodeUnicode(b64) {
  const cleaned = String(b64).replace(/\n/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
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

// 返回 Contents API 数组；目录不存在或 path 指向文件 → null
export async function listDir(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO +
      '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-site'
      }
    }
  );

  if (res.status === 404) return null;
  if (!res.ok) throw new Error('列出 ' + path + ' 失败：' + res.status);

  const data = await res.json();
  if (!Array.isArray(data)) return null;
  return data;
}

// 422 语义多（路径非法 / branch 不存在 / 内容过大 / sha 冲突）
// 只有明确和 sha 相关的才算 ConflictError
async function read422Body(res) {
  let bodyText = '';
  try { bodyText = await res.text(); } catch (e) { bodyText = ''; }
  const conflict = /sha/i.test(bodyText) &&
                   /(wasn'?t supplied|is at|does not match|conflict|already exists)/i.test(bodyText);
  return { conflict: conflict, body: bodyText };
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

  if (res.status === 409) {
    throw new ConflictError(path);
  }
  if (res.status === 422) {
    const r422 = await read422Body(res);
    if (r422.conflict) throw new ConflictError(path);
    throw new Error('写入 ' + path + ' 失败：422 ' + r422.body);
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

  if (res.status === 409) {
    throw new ConflictError(path);
  }
  if (res.status === 422) {
    const r422 = await read422Body(res);
    if (r422.conflict) throw new ConflictError(path);
    throw new Error('删除 ' + path + ' 失败：422 ' + r422.body);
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

  if (res.status === 409) {
    throw new ConflictError(path);
  }
  if (res.status === 422) {
    const r422 = await read422Body(res);
    if (r422.conflict) throw new ConflictError(path);
    throw new Error('写入 ' + path + ' 失败：422 ' + r422.body);
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error('写入 ' + path + ' 失败：' + res.status + ' ' + text);
  }
  return res.json();
}

// safeUpdate：读-改-写 + 乐观锁重试
//   mutator(current) 返回序列化字符串 → 写回；返回 null/undefined → 跳过
//   options: { maxRetries = 3, defaultEmpty = [] }
//   只读一次 meta（含 base64 content）避免双倍配额；meta.content 为空时 fallback 到 getRaw
export async function safeUpdate(token, path, mutator, message, options) {
  options = options || {};
  const maxRetries = options.maxRetries || 3;
  let defaultEmpty = options.defaultEmpty;
  if (defaultEmpty === undefined) defaultEmpty = [];

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const meta = await getFileMeta(token, path);

    let current;
    if (!meta) {
      current = Array.isArray(defaultEmpty)
        ? defaultEmpty.slice()
        : Object.assign({}, defaultEmpty);
    } else {
      let raw = null;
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

    const next = await mutator(current);
    if (next === null || next === undefined) {
      return { success: true, skipped: true, value: current };
    }

    const content = typeof next === 'string' ? next : JSON.stringify(next, null, 2) + '\n';

    try {
      await putFile(token, path, content, message, meta ? meta.sha : null);
      return { success: true, value: current, retries: attempt };
    } catch (e) {
      if (e.name === 'ConflictError' && attempt < maxRetries - 1) {
        await new Promise(function(r) {
          setTimeout(r, 80 + Math.random() * 250);
        });
        continue;
      }
      throw e;
    }
  }
  throw new Error('并发冲突重试 ' + maxRetries + ' 次后仍失败，请稍后重试');
}

export async function getInstallationToken(env) {
  const now = Date.now();
  if (_cachedToken && _cachedExpiry > now + 60000) {
    return _cachedToken;
  }
  _cachedToken = null;
  _cachedExpiry = 0;

  const jwt = await createJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY);
  const instRes = await fetch('https://api.github.com/app/installations', {
    headers: {
      'Authorization': 'Bearer ' + jwt,
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'facesworld-site'
    }
  });
  if (!instRes.ok) {
    const err = new Error('获取 installations 失败：' + instRes.status);
    err._source = 'github.getInstallationToken.installations';
    throw err;
  }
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
  if (!tokenRes.ok) {
    const err = new Error('获取 access token 失败：' + tokenRes.status);
    err._source = 'github.getInstallationToken.access_token';
    throw err;
  }

  const tokenData = await tokenRes.json();
  if (!tokenData || !tokenData.token) {
    throw new Error('GitHub 返回的 access_token 为空');
  }

  // token 有效期 1 小时，缓存 55 分钟留余量
  _cachedToken = tokenData.token;
  _cachedExpiry = now + 55 * 60 * 1000;
  return _cachedToken;
}

export async function getFileBinary(token, path) {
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
  if (!res.ok) throw new Error('读取二进制 ' + path + ' 失败：' + res.status);
  const buf = await res.arrayBuffer();
  return b64EncodeBytes(new Uint8Array(buf));
}

// ============================================================
// 修订历史相关（用于 /api/page-history 和 /api/page-revert）
// ============================================================

// 列出某个文件的 commit 历史
// 返回 [{ sha, message, authorName, committedAt, authorLogin }, ...]
export async function listCommits(token, path, limit) {
  const n = Math.min(Math.max(limit || 30, 1), 100);
  const url = 'https://api.github.com/repos/' + OWNER + '/' + REPO +
    '/commits?path=' + encodeURIComponent(path) +
    '&sha=' + BRANCH + '&per_page=' + n;

  const res = await fetch(url, {
    headers: {
      'Authorization': 'token ' + token,
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'facesworld-site'
    }
  });

  if (res.status === 404) return null;
  if (!res.ok) throw new Error('列出 ' + path + ' 的历史失败：' + res.status);

  const data = await res.json();
  if (!Array.isArray(data)) return null;

  return data.map(function (c) {
    return {
      sha: c.sha,
      message: c.commit && c.commit.message || '',
      authorName: c.commit && c.commit.author && c.commit.author.name || '',
      committedAt: c.commit && c.commit.author && c.commit.author.date || '',
      authorLogin: c.author && c.author.login || null
    };
  });
}

// 读取指定 commit（或 branch / tag）下的文件内容
export async function getFileAtRef(token, path, ref) {
  if (!/^[a-f0-9]{7,40}$/i.test(ref) && ref !== BRANCH) {
    throw new Error('无效的 ref：' + ref);
  }
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path +
    '?ref=' + ref,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3.raw',
        'User-Agent': 'facesworld-site'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取 ' + path + '@' + ref + ' 失败：' + res.status);
  return res.text();
}

function b64EncodeBytes(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}