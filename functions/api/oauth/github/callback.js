// GET /api/oauth/github/callback?code=...&state=...
// Exchanges the one-time authorization code, resolves the GitHub identity,
// creates or loads the linked Facesworld account, and issues the normal sid.

import {
  createSession,
  getCookie,
  getUserFromRequest,
  makeSetCookie,
  randomHex,
  SESSION_DAYS,
} from '../../../_lib/auth.js';

const STATE_COOKIE = '__Host-fw_github_oauth';

function emailAlreadyLinkedError() {
  const error = new Error('The verified GitHub email is already linked to another account');
  error.code = 'github_email_in_use';
  return error;
}

function safeReturnPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return '/';
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return '/';

  try {
    const url = new URL(value, 'https://facesworld.invalid');
    return url.origin === 'https://facesworld.invalid' ? url.pathname + url.search + url.hash : '/';
  } catch (e) {
    return '/';
  }
}

function redirectToLogin(request, error, returnPath) {
  const url = new URL('/login.html', request.url);
  url.searchParams.set('return', safeReturnPath(returnPath));
  url.searchParams.set('oauth', error);
  return new Response(null, {
    status: 302,
    headers: { Location: url.toString(), 'Cache-Control': 'no-store' },
  });
}

function redirectToReturn(request, returnPath, status) {
  const destination = new URL(safeReturnPath(returnPath), request.url);
  destination.searchParams.set('reauth', status);
  return new Response(null, {
    status: 302,
    headers: { Location: destination.toString(), 'Cache-Control': 'no-store' },
  });
}

function redirectForFlow(request, mode, error, returnPath) {
  if (mode === 'reauth') {
    // 重新验证失败时带上原因，前端才能把「未关联 GitHub」与网络/过期等
    // 临时错误区分开，避免让密码账号对着一个永远失败的重试按钮死循环。
    let reason = 'failed';
    if (error === 'github_cancelled') reason = 'cancelled';
    else if (error === 'github_not_linked' || error === 'github_state') reason = error;
    return redirectToReturn(
      request,
      returnPath,
      reason,
    );
  }
  return redirectToLogin(request, error, returnPath);
}

function clearStateCookie(headers) {
  headers.append(
    'Set-Cookie',
    STATE_COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0',
  );
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  let mismatch = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    mismatch |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return mismatch === 0;
}

async function makeUsername(env, githubLogin, githubId) {
  const cleanLogin = String(githubLogin || 'user')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 8) || 'user';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(githubId));
  const suffix = Array.from(new Uint8Array(digest).slice(0, 4))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  const base = 'gh_' + cleanLogin + '_' + suffix;

  for (let attempt = 0; attempt < 100; attempt++) {
    const username =
      attempt === 0
        ? base
        : base.slice(0, 18 - String(attempt).length) + '_' + String(attempt);
    const found = await env.DB.prepare('SELECT id FROM users WHERE LOWER(username) = ?')
      .bind(username.toLowerCase())
      .first();
    if (!found) return username;
  }
  throw new Error('Unable to allocate a unique username for the GitHub account');
}

async function insertAccount(env, username, providerId, salt, passwordHash, now, email) {
  const statements = [
    env.DB.prepare(
      'INSERT INTO users (username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?)',
    ).bind(username, passwordHash, salt, now),
    env.DB.prepare(
      'INSERT INTO oauth_accounts (user_id, provider, provider_user_id, created_at) ' +
        'SELECT id, ?, ?, ? FROM users WHERE username = ?',
    ).bind('github', providerId, now, username),
  ];
  if (email) {
    statements.push(
      env.DB.prepare(
        'INSERT INTO user_emails (user_id, email, is_primary, created_at) ' +
          'SELECT id, ?, 1, ? FROM users WHERE username = ?',
      ).bind(email, now, username),
    );
  }
  return env.DB.batch(statements);
}

async function getOrCreateUser(env, githubUser, email) {
  const providerId = String(githubUser.id);
  let linked = await env.DB.prepare(
    'SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?',
  )
    .bind('github', providerId)
    .first();
  if (linked) return linked.user_id;

  const username = await makeUsername(env, githubUser.login, providerId);
  const salt = randomHex(16);
  const unguessablePasswordHash = randomHex(32);
  const now = Date.now();
  if (email) {
    const existingEmail = await env.DB.prepare(
      'SELECT user_id FROM user_emails WHERE LOWER(email) = LOWER(?)',
    )
      .bind(email)
      .first();
    if (existingEmail) throw emailAlreadyLinkedError();
  }

  try {
    let results;
    try {
      results = await insertAccount(
        env,
        username,
        providerId,
        salt,
        unguessablePasswordHash,
        now,
        email,
      );
    } catch (error) {
      if (!email || !/UNIQUE constraint failed: user_emails\.email/i.test(String(error))) {
        throw error;
      }
      throw emailAlreadyLinkedError();
    }
    const userId = results && results[0] && results[0].meta && results[0].meta.last_row_id;
    if (!userId) throw new Error('GitHub account registration did not return a user ID');
    return userId;
  } catch (error) {
    // Concurrent callbacks for the same GitHub identity may race to create it.
    linked = await env.DB.prepare(
      'SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?',
    )
      .bind('github', providerId)
      .first();
    if (linked) return linked.user_id;
    throw error;
  }
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state') || '';
  const cookie = getCookie(request, STATE_COOKIE) || '';
  const separator = cookie.indexOf('.');
  const modeSeparator = cookie.lastIndexOf('.');
  const cookieState = separator < 0 ? '' : cookie.slice(0, separator);
  const modeValue = modeSeparator > separator ? cookie.slice(modeSeparator + 1) : '';
  const reauthMatch = /^reauth:(\d+)$/.exec(modeValue);
  const mode = reauthMatch ? 'reauth' : modeValue === 'register' ? 'register' : 'login';
  const expectedUserId = reauthMatch ? reauthMatch[1] : '';
  let returnPath = '/';

  if (separator >= 0 && modeSeparator > separator) {
    try {
      returnPath = safeReturnPath(decodeURIComponent(cookie.slice(separator + 1, modeSeparator)));
    } catch (e) {
      returnPath = '/';
    }
  }

  if (!/^[a-f0-9]{64}$/.test(state) || !constantTimeEqual(state, cookieState)) {
    const response = redirectForFlow(request, mode, 'github_state', returnPath);
    clearStateCookie(response.headers);
    return response;
  }

  const providerError = url.searchParams.get('error');
  if (providerError) {
    const response = redirectForFlow(
      request,
      mode,
      providerError === 'access_denied' ? 'github_cancelled' : 'github_failed',
      returnPath,
    );
    clearStateCookie(response.headers);
    return response;
  }

  const code = url.searchParams.get('code');
  if (
    !code ||
    !env.GITHUB_OAUTH_CLIENT_ID ||
    !env.GITHUB_OAUTH_CLIENT_SECRET ||
    !env.GITHUB_OAUTH_REDIRECT_URI
  ) {
    const response = redirectForFlow(request, mode, 'github_unavailable', returnPath);
    clearStateCookie(response.headers);
    return response;
  }

  try {
    const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: env.GITHUB_OAUTH_CLIENT_ID,
        client_secret: env.GITHUB_OAUTH_CLIENT_SECRET,
        code,
        redirect_uri: env.GITHUB_OAUTH_REDIRECT_URI,
      }),
    });
    if (!tokenResponse.ok) throw new Error('GitHub token exchange failed');
    const tokenData = await tokenResponse.json();
    if (!tokenData.access_token) throw new Error('GitHub did not return an access token');

    const userResponse = await fetch('https://api.github.com/user', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + tokenData.access_token,
        'User-Agent': 'Facesworld',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!userResponse.ok) throw new Error('GitHub profile lookup failed');
    const githubUser = await userResponse.json();
    if (!Number.isSafeInteger(githubUser.id) || githubUser.id <= 0 || !githubUser.login) {
      throw new Error('GitHub returned an invalid user identity');
    }

    const linked = await env.DB.prepare(
      'SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?',
    )
      .bind('github', String(githubUser.id))
      .first();
    if (mode === 'reauth') {
      const currentUser = await getUserFromRequest(request, env);
      const currentToken = getCookie(request, 'sid');
      if (
        !currentUser ||
        String(currentUser.id) !== expectedUserId ||
        !linked ||
        String(linked.user_id) !== expectedUserId ||
        !currentToken
      ) {
        const reason = currentUser && !linked ? 'github_not_linked' : 'failed';
        const response = redirectToReturn(request, returnPath, reason);
        clearStateCookie(response.headers);
        return response;
      }

      const sessionToken = randomHex(32);
      const now = new Date();
      const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 3600 * 1000);
      const result = await env.DB.prepare(
        'UPDATE sessions SET token = ?, created_at = ?, expires_at = ? ' +
          'WHERE token = ? AND user_id = ?',
      )
        .bind(
          sessionToken,
          now.toISOString(),
          expires.toISOString(),
          currentToken,
          currentUser.id,
        )
        .run();
      if (!result || !result.meta || result.meta.changes !== 1) {
        throw new Error('GitHub reauthentication could not rotate the active session');
      }

      const response = redirectToReturn(request, returnPath, 'success');
      response.headers.append(
        'Set-Cookie',
        makeSetCookie('sid', sessionToken, SESSION_DAYS * 24 * 3600, env),
      );
      clearStateCookie(response.headers);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    }

    if (!linked && mode !== 'register') {
      const response = redirectToLogin(request, 'github_not_registered', returnPath);
      clearStateCookie(response.headers);
      return response;
    }

    let userId;
    if (linked) {
      userId = linked.user_id;
    } else {
      const emailResponse = await fetch('https://api.github.com/user/emails', {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: 'Bearer ' + tokenData.access_token,
          'User-Agent': 'Facesworld',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
      if (!emailResponse.ok) throw new Error('GitHub email lookup failed');
      const githubEmails = await emailResponse.json();
      const primaryEmail = Array.isArray(githubEmails)
        ? githubEmails.find((entry) => entry && entry.primary && entry.verified && entry.email)
        : null;
      userId = await getOrCreateUser(
        env,
        githubUser,
        primaryEmail ? String(primaryEmail.email).trim().toLowerCase() : '',
      );
    }
    const userExists = await env.DB.prepare('SELECT id FROM users WHERE id = ?')
      .bind(userId)
      .first();
    if (!userExists) throw new Error('The linked Facesworld account no longer exists');
    const sessionToken = await createSession(env, userId);

    const response = new Response(null, {
      status: 302,
      headers: { Location: new URL(returnPath, request.url).toString() },
    });
    response.headers.append(
      'Set-Cookie',
      makeSetCookie('sid', sessionToken, SESSION_DAYS * 24 * 3600, env),
    );
    clearStateCookie(response.headers);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    console.error('[github-oauth] sign-in failed:', error && error.message);
    const response = redirectForFlow(
      request,
      mode,
      error && error.code === 'github_email_in_use' ? 'github_email_in_use' : 'github_failed',
      returnPath,
    );
    clearStateCookie(response.headers);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }
}
