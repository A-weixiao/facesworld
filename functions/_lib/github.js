// GitHub App 认证与 Contents API 封装
// 依赖：无
// 导出：文件读写、目录列出、二进制文件、乐观锁更新、commit 历史
//
// 认证流程：
//   1. 以 App ID 与私钥签发 JWT（RS256，有效期 10 分钟）
//   2. 以 JWT 调用 /app/installations 获取安装 ID
//   3. 以安装 ID 换取 installation access token（有效期 1 小时）
//
// token 缓存在模块作用域中，有效期内复用。Worker 实例复用时
// 可避免每次请求都重新签发。

const OWNER = 'A-weixiao';
const REPO = 'facesworld';
const BRANCH = 'main';

// 内容冲突异常。调用方可通过 err.name === 'ConflictError' 识别。
export class ConflictError extends Error {
  constructor(path) {
    super('文件已被他人修改：' + path);
    this.name = 'ConflictError';
    this.path = path;
  }
}

/**
 * 把上游响应体压成一句可对外展示的话。
 *
 * 为什么需要它：这些 Error 的 message 会经 api/* 的 catch 原样回给客户端
 * （全仓 99 处 `error: e.message`）。而 GitHub 的 4xx/5xx 响应体是原样的
 * JSON，里面带着仓库名、文件路径、ref、甚至 App 的权限提示 —— 等于把
 * 内部结构交给任何能触发一次写失败的人。
 *
 * 所以 message 只保留"做什么失败了 + 状态码"，响应体截断后塞进
 * `detail` 字段，由 logError 写日志而不下发。
 *
 * 注意：ConflictError 不走这里，它的文案本身就是给用户看的。
 */
function upstreamError(what, path, status, body) {
  const detail = String(body || '').slice(0, 500);
  const err = new Error(what + ' ' + path + ' 失败（HTTP ' + status + '）');
  err.status = status;
  err.detail = detail;
  err.upstreamPath = path;
  return err;
}

/**
 * 给错误附加 HTTP 状态码。
 *
 * 调用方需要按状态区分处理：404 是"文件不存在"（正常分支），403 是权限
 * 问题，5xx 是上游故障。而 message 里带状态码只能给人看，代码没法用。
 */
function withStatus(err, status) {
  err.status = status;
  return err;
}

let _cachedToken = null;
let _cachedExpiry = 0;

async function createJwt(appId, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  // iat 提前 60 秒，避免时钟偏差；exp 设为 9 分钟，预留余量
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
    ['sign'],
  );
}

function base64url(bytes) {
  let str = '';
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// 以 UTF-8 编码将字符串转换为 base64，用于 Contents API 的 content 字段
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
        Authorization: 'token ' + token,
        Accept: 'application/vnd.github.v3.raw',
        'User-Agent': 'facesworld-site',
      },
    },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw withStatus(new Error('读取 ' + path + ' 失败'), res.status);
  return res.text();
}

export async function getFileMeta(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        Authorization: 'token ' + token,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-site',
      },
    },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw withStatus(new Error('读取 ' + path + ' 元数据失败'), res.status);
  return res.json();
}

// 返回 Contents API 的数组。目录不存在或 path 指向文件时返回 null。
export async function listDir(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        Authorization: 'token ' + token,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-site',
      },
    },
  );

  if (res.status === 404) return null;
  if (!res.ok) throw withStatus(new Error('列出 ' + path + ' 失败'), res.status);

  const data = await res.json();
  if (!Array.isArray(data)) return null;
  return data;
}

// 422 的语义较多，可能为路径非法、branch 不存在、内容过大、sha 冲突。
// 仅当响应体明确提及 sha 相关错误时才视为 ConflictError。
async function read422Body(res) {
  let bodyText = '';
  try {
    bodyText = await res.text();
  } catch (e) {
    bodyText = '';
  }
  const conflict =
    /sha/i.test(bodyText) &&
    /(wasn'?t supplied|is at|does not match|conflict|already exists)/i.test(bodyText);
  return { conflict: conflict, body: bodyText };
}

export async function putFile(token, path, content, message, sha) {
  const body = {
    message: message,
    content: b64EncodeUnicode(content),
    branch: BRANCH,
  };
  if (sha) body.sha = sha;

  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path,
    {
      method: 'PUT',
      headers: {
        Authorization: 'token ' + token,
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'facesworld-site',
      },
      body: JSON.stringify(body),
    },
  );

  if (res.status === 409) {
    throw new ConflictError(path);
  }
  if (res.status === 422) {
    const r422 = await read422Body(res);
    if (r422.conflict) throw new ConflictError(path);
    throw upstreamError('写入', path, 422, r422.body);
  }
  if (!res.ok) {
    const text = await res.text();
    throw upstreamError('写入', path, res.status, text);
  }
  return res.json();
}

export async function deleteFile(token, path, message, sha) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path,
    {
      method: 'DELETE',
      headers: {
        Authorization: 'token ' + token,
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'facesworld-site',
      },
      body: JSON.stringify({ message: message, sha: sha, branch: BRANCH }),
    },
  );

  if (res.status === 409) {
    throw new ConflictError(path);
  }
  if (res.status === 422) {
    const r422 = await read422Body(res);
    if (r422.conflict) throw new ConflictError(path);
    throw upstreamError('删除', path, 422, r422.body);
  }
  if (!res.ok) {
    const text = await res.text();
    throw upstreamError('删除', path, res.status, text);
  }
  return res.json();
}

export async function putBinaryFile(token, path, base64Content, message, sha) {
  const body = {
    message: message,
    content: base64Content,
    branch: BRANCH,
  };
  if (sha) body.sha = sha;

  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path,
    {
      method: 'PUT',
      headers: {
        Authorization: 'token ' + token,
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'facesworld-site',
      },
      body: JSON.stringify(body),
    },
  );

  if (res.status === 409) {
    throw new ConflictError(path);
  }
  if (res.status === 422) {
    const r422 = await read422Body(res);
    if (r422.conflict) throw new ConflictError(path);
    throw upstreamError('写入', path, 422, r422.body);
  }
  if (!res.ok) {
    const text = await res.text();
    throw upstreamError('写入', path, res.status, text);
  }
  return res.json();
}

// 读-改-写，带乐观锁重试
//
//   mutator(current)  返回序列化字符串时写回；返回 null 或 undefined 时跳过
//   options.maxRetries  默认 3
//   options.defaultEmpty  文件不存在时的初始值，默认 []
//
// 仅读取一次 meta（含 base64 content），避免双倍配额消耗。
// meta.content 为空时回退至 getFileRaw。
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
        try {
          raw = b64DecodeUnicode(meta.content);
        } catch (e) {
          raw = null;
        }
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
          throw upstreamError('解析', path, 0, e.message);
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
        // 随机退避，避免并发冲突持续重试
        await new Promise(function (r) {
          setTimeout(r, 80 + Math.random() * 250);
        });
        continue;
      }
      throw e;
    }
  }
  throw new Error('并发冲突重试 ' + maxRetries + ' 次后仍失败，请稍后重试');
}

// 获取 installation access token
//
// 有效期 1 小时，缓存 55 分钟以留出余量。缓存为模块作用域变量，
// 在 Worker 实例复用时生效。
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
      Authorization: 'Bearer ' + jwt,
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'facesworld-site',
    },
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
        Authorization: 'Bearer ' + jwt,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-site',
      },
    },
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

  _cachedToken = tokenData.token;
  _cachedExpiry = now + 55 * 60 * 1000;
  return _cachedToken;
}

// 以 base64 形式读取二进制文件。文件不存在时返回 null。
export async function getFileBinary(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        Authorization: 'token ' + token,
        Accept: 'application/vnd.github.v3.raw',
        'User-Agent': 'facesworld-site',
      },
    },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw withStatus(new Error('读取二进制 ' + path + ' 失败'), res.status);
  const buf = await res.arrayBuffer();
  return b64EncodeBytes(new Uint8Array(buf));
}

// 修订历史相关。用于 /api/page-history 与 /api/page-revert。

// 列出指定文件的 commit 历史
//
// 返回 [{ sha, message, authorName, committedAt, authorLogin }]
export async function listCommits(token, path, limit) {
  const n = Math.min(Math.max(limit || 30, 1), 100);
  const url =
    'https://api.github.com/repos/' +
    OWNER +
    '/' +
    REPO +
    '/commits?path=' +
    encodeURIComponent(path) +
    '&sha=' +
    BRANCH +
    '&per_page=' +
    n;

  const res = await fetch(url, {
    headers: {
      Authorization: 'token ' + token,
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'facesworld-site',
    },
  });

  if (res.status === 404) return null;
  if (!res.ok) throw withStatus(new Error('列出 ' + path + ' 的历史失败'), res.status);

  const data = await res.json();
  if (!Array.isArray(data)) return null;

  return data.map(function (c) {
    return {
      sha: c.sha,
      message: (c.commit && c.commit.message) || '',
      authorName: (c.commit && c.commit.author && c.commit.author.name) || '',
      committedAt: (c.commit && c.commit.author && c.commit.author.date) || '',
      authorLogin: (c.author && c.author.login) || null,
    };
  });
}

// 读取指定 commit（或 branch / tag）下的文件内容
export async function getFileAtRef(token, path, ref) {
  if (!/^[a-f0-9]{7,40}$/i.test(ref) && ref !== BRANCH) {
    throw new Error('无效的 ref：' + ref);
  }
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + ref,
    {
      headers: {
        Authorization: 'token ' + token,
        Accept: 'application/vnd.github.v3.raw',
        'User-Agent': 'facesworld-site',
      },
    },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw withStatus(new Error('读取 ' + path + '@' + ref + ' 失败'), res.status);
  return res.text();
}

function b64EncodeBytes(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

// 读取 GitHub 响应，非 2xx 一律抛错。
//
// 原先这个函数的六步 fetch 一个 res.ok 都没检查，只有前两个的 .json()
// 被取用，最关键的"更新分支 ref"那一步返回值被整个丢弃。任一步失败
// （分支被推进 → 422、限流 → 403、blob 内容超限 → 422）都不会抛错，
// 函数带着 newCommitData.sha === undefined 正常返回：
//   · sync-backlinks.js 打印"成功批量修复 N 个文件，Commit SHA: undefined"
//   · move-page.js 据此认为链接已修好，接着基于未修改的旧内容重建反链
//   · 没有任何一层会重试
// 静默数据损坏比直接报错难查得多，所以这里必须硬失败。
async function readGithubJson(res, what) {
  if (!res.ok) {
    let detail = '';
    try {
      detail = await res.text();
    } catch (e) {}
    throw new Error(
      what + ' 失败：HTTP ' + res.status + (detail ? ' — ' + detail.slice(0, 300) : ''),
    );
  }
  try {
    return await res.json();
  } catch (e) {
    throw new Error(what + ' 返回的不是合法 JSON');
  }
}

// 批量提交多个文件（只生成一个 commit）
export async function commitMultipleFiles(token, files, message) {
  // files 格式: [{ path: 'xxx.html', content: '...' }]
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('批量提交失败：没有要提交的文件');
  }

  const authHeaders = { Authorization: 'token ' + token, 'User-Agent': 'facesworld-site' };

  // 1. 获取当前 main 分支的最新 commit SHA
  const refRes = await fetch(
    `https://api.github.com/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`,
    { headers: authHeaders },
  );
  const refData = await readGithubJson(refRes, '读取分支 ref');
  const latestCommitSha = refData && refData.object && refData.object.sha;
  if (!latestCommitSha) throw withStatus(new Error('读取分支 ref 失败：响应里没有 commit SHA'), 502);

  // 2. 获取该 commit 对应的 tree SHA
  const commitRes = await fetch(
    `https://api.github.com/repos/${OWNER}/${REPO}/git/commits/${latestCommitSha}`,
    { headers: authHeaders },
  );
  const commitData = await readGithubJson(commitRes, '读取基础 commit');
  const baseTreeSha = commitData && commitData.tree && commitData.tree.sha;
  if (!baseTreeSha) throw withStatus(new Error('读取基础 commit 失败：响应里没有 tree SHA'), 502);

  // 3. 为每个文件创建 blob
  //
  // sha 缺失时绝不能把 { sha: undefined } 塞进 tree —— GitHub 会接受这种
  // 请求并生成一个空文件，把原内容覆盖掉。
  const tree = [];
  for (const file of files) {
    const blobRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/git/blobs`, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders),
      body: JSON.stringify({ content: b64EncodeUnicode(file.content), encoding: 'base64' }),
    });
    const blobData = await readGithubJson(blobRes, '创建 blob（' + file.path + '）');
    if (!blobData || !blobData.sha) {
      throw new Error('创建 blob 失败：' + file.path + ' 的响应里没有 sha');
    }
    tree.push({ path: file.path, mode: '100644', type: 'blob', sha: blobData.sha });
  }

  // 4. 创建新的 tree
  const newTreeRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/git/trees`, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders),
    body: JSON.stringify({ base_tree: baseTreeSha, tree }),
  });
  const newTreeData = await readGithubJson(newTreeRes, '创建 tree');
  if (!newTreeData || !newTreeData.sha) {
    throw new Error('创建 tree 失败：响应里没有 sha');
  }

  // 5. 创建新的 commit
  const newCommitRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/git/commits`, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders),
    body: JSON.stringify({ message, tree: newTreeData.sha, parents: [latestCommitSha] }),
  });
  const newCommitData = await readGithubJson(newCommitRes, '创建 commit');
  if (!newCommitData || !newCommitData.sha) {
    throw new Error('创建 commit 失败：响应里没有 sha');
  }

  // 6. 更新分支 ref 指向新 commit
  //
  // 这一步失败意味着"commit 建好了但分支没动" —— 调用方会看到旧内容、
  // 收不到任何信号。原实现把返回值直接丢弃，正是静默失败的核心。
  const patchRes = await fetch(
    `https://api.github.com/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`,
    {
      method: 'PATCH',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders),
      body: JSON.stringify({ sha: newCommitData.sha, force: false }),
    },
  );
  await readGithubJson(patchRes, '更新分支 ref');

  return newCommitData.sha;
}
