// GET /api/oauth/github/start?return=/
// Redirects the visitor to GitHub's OAuth authorization page.

import { getUserFromRequest, randomHex } from '../../../_lib/auth.js';
import { json } from '../../../_lib/http.js';

const STATE_COOKIE = '__Host-fw_github_oauth';
const STATE_TTL_SECONDS = 600;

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

function stateCookie(value, maxAge) {
  // __Host- requires Secure, Path=/, and no Domain, preventing sibling cookie injection.
  return (
    STATE_COOKIE +
    '=' +
    encodeURIComponent(value) +
    '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' +
    maxAge
  );
}

export async function onRequestGet({ request, env }) {
  if (!env.GITHUB_OAUTH_CLIENT_ID || !env.GITHUB_OAUTH_REDIRECT_URI) {
    return new Response('GitHub 登录尚未配置，请稍后再试。', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  let redirectUri;
  try {
    redirectUri = new URL(env.GITHUB_OAUTH_REDIRECT_URI);
  } catch (e) {
    console.error('[github-oauth] invalid callback URL configuration');
    return json({ error: 'GitHub 登录配置无效' }, 500);
  }
  if (
    redirectUri.protocol !== 'https:' ||
    redirectUri.pathname !== '/api/oauth/github/callback' ||
    redirectUri.search ||
    redirectUri.hash
  ) {
    console.error('[github-oauth] invalid callback URL configuration');
    return json({ error: 'GitHub 登录配置无效' }, 500);
  }

  const url = new URL(request.url);
  const returnPath = safeReturnPath(url.searchParams.get('return'));
  const requestedMode = url.searchParams.get('mode');
  let mode = requestedMode === 'register' ? 'register' : 'login';
  if (requestedMode === 'reauth') {
    const user = await getUserFromRequest(request, env);
    if (!user) return json({ error: '请先登录' }, 401, { 'Cache-Control': 'no-store' });

    // 重新验证只对已经关联 GitHub 的账号有意义。未关联时直接带回
    // 设置页说明原因，不把用户送到 GitHub 再回来报一个模糊的失败。
    function backToSettings(status) {
      const destination = new URL(returnPath, url);
      destination.searchParams.set('reauth', status);
      return new Response(null, {
        status: 302,
        headers: { Location: destination.toString(), 'Cache-Control': 'no-store' },
      });
    }

    let linked = null;
    try {
      linked = await env.DB.prepare(
        'SELECT user_id FROM oauth_accounts WHERE provider = ? AND user_id = ? LIMIT 1',
      )
        .bind('github', user.id)
        .first();
    } catch (e) {
      console.error('[github-oauth] linked account lookup failed');
      return backToSettings('failed');
    }
    if (!linked) return backToSettings('github_not_linked');
    mode = 'reauth:' + user.id;
  }
  const state = randomHex(32);
  const cookieValue = state + '.' + encodeURIComponent(returnPath) + '.' + mode;
  const authorizeUrl = new URL('https://github.com/login/oauth/authorize');
  authorizeUrl.searchParams.set('client_id', env.GITHUB_OAUTH_CLIENT_ID);
  authorizeUrl.searchParams.set('redirect_uri', redirectUri.toString());
  authorizeUrl.searchParams.set('scope', requestedMode === 'reauth' ? 'read:user' : 'user:email');
  authorizeUrl.searchParams.set('state', state);

  const headers = new Headers({
    Location: authorizeUrl.toString(),
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', stateCookie(cookieValue, STATE_TTL_SECONDS));
  return new Response(null, { status: 302, headers });
}
