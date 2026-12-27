import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequestGet as startOAuth } from '../../functions/api/oauth/github/start.js';
import { onRequestGet as finishOAuth } from '../../functions/api/oauth/github/callback.js';

const env = {
  GITHUB_OAUTH_CLIENT_ID: 'test-client-id',
  GITHUB_OAUTH_CLIENT_SECRET: 'test-client-secret',
  GITHUB_OAUTH_REDIRECT_URI: 'https://fswd.wwxx.uk/api/oauth/github/callback',
};
const validState = 'a'.repeat(64);

function makeDb(options) {
  const state = {
    linked: null,
    emailAlreadyUsed: !!(options && options.emailAlreadyUsed),
    batches: [],
    sessionInserted: false,
    sessionRotated: false,
  };

  const db = {
    prepare(sql) {
      let params = [];
      const statement = {
        sql,
        bind(...values) {
          params = values;
          statement.values = values;
          return statement;
        },
        async first() {
          if (sql.includes('FROM oauth_accounts')) return state.linked;
          if (sql.includes('FROM user_emails')) {
            return state.emailAlreadyUsed ? { user_id: 7 } : null;
          }
          if (sql.includes('LOWER(username)')) return null;
          if (sql.includes('FROM users WHERE id = ?')) return { id: params[0] };
          return null;
        },
        async run() {
          if (sql.includes('INSERT INTO sessions')) state.sessionInserted = true;
          if (sql.includes('UPDATE sessions SET token')) state.sessionRotated = true;
          return {};
        },
      };
      return statement;
    },
    async batch(statements) {
      state.batches.push(statements.map((statement) => statement));
      state.linked = { user_id: 42 };
      return [{ meta: { last_row_id: 42 } }, {}, {}];
    },
  };
  return { db, state };
}

function makeReauthDb(linkedUserId) {
  const state = { sessionRotated: false };
  const db = {
    prepare(sql) {
      let params = [];
      const statement = {
        sql,
        bind(...values) {
          params = values;
          statement.values = values;
          return statement;
        },
        async first() {
          if (sql.includes('FROM oauth_accounts')) return { user_id: linkedUserId };
          if (sql.includes('FROM sessions s JOIN users')) {
            return {
              token: 'active-session',
              expires_at: new Date(Date.now() + 86400000).toISOString(),
              id: 42,
              username: 'account-owner',
              is_owner: 0,
              is_admin: 0,
              mute_until: 0,
              ban_until: 0,
              last_active_at: Date.now(),
              trusted: 0,
              email: '',
              created_at: Date.now(),
            };
          }
          if (sql.includes('SELECT email FROM user_emails')) return null;
          return null;
        },
        async run() {
          if (sql.includes('UPDATE sessions SET token')) {
            state.sessionRotated = true;
            state.sessionParams = params;
            return { meta: { changes: 1 } };
          }
          return {};
        },
      };
      return statement;
    },
  };
  return { db, state };
}

test('OAuth start requests only GitHub email access and stores a safe return path', async () => {
  const request = new Request(
    'https://fswd.wwxx.uk/api/oauth/github/start?return=https%3A%2F%2Fevil.example%2F',
  );
  const response = await startOAuth({ request, env });
  const location = new URL(response.headers.get('Location'));
  const cookie = response.headers.get('Set-Cookie').split(';')[0];

  assert.equal(response.status, 302);
  assert.equal(location.searchParams.get('scope'), 'user:email');
  assert.equal(location.searchParams.get('state').length, 64);
  assert.equal(location.searchParams.get('redirect_uri'), env.GITHUB_OAUTH_REDIRECT_URI);
  assert.match(cookie, /^__Host-fw_github_oauth=/);
  assert.match(response.headers.get('Set-Cookie'), /; Path=\/; HttpOnly; Secure; SameSite=Lax;/);
  const cookieValue = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
  assert.equal(cookieValue.split('.').slice(-2)[0], '%2F');
  assert.equal(cookieValue.split('.').at(-1), 'login');
});

test('reauth start requires a session and binds the state to its account', async () => {
  const db = {
    prepare(sql) {
      return {
        bind() {
          return {
            async first() {
              if (sql.includes('FROM sessions s JOIN users')) {
                return {
                  token: 'active-session',
                  expires_at: new Date(Date.now() + 86400000).toISOString(),
                  id: 42,
                  username: 'account-owner',
                  is_owner: 0,
                  is_admin: 0,
                  mute_until: 0,
                  ban_until: 0,
                  last_active_at: Date.now(),
                  trusted: 0,
                  email: '',
                  created_at: Date.now(),
                };
              }
              // 账号 42 已关联 GitHub（重新验证的前提）。
              if (sql.includes('FROM oauth_accounts')) return { user_id: 42 };
              return null;
            },
          };
        },
      };
    },
  };
  const request = new Request(
    'https://fswd.wwxx.uk/api/oauth/github/start?mode=reauth&return=%2Fusers%2F42',
    { headers: { Cookie: 'sid=active-session' } },
  );
  const response = await startOAuth({ request, env: { ...env, DB: db } });
  const cookieValue = decodeURIComponent(
    response.headers.get('Set-Cookie').split(';')[0].split('=').slice(1).join('='),
  );
  const authorizeUrl = new URL(response.headers.get('Location'));

  assert.equal(response.status, 302);
  assert.equal(authorizeUrl.searchParams.get('scope'), 'read:user');
  assert.equal(cookieValue.split('.').at(-1), 'reauth:42');

  const unauthenticated = await startOAuth({
    request: new Request('https://fswd.wwxx.uk/api/oauth/github/start?mode=reauth'),
    env: { ...env, DB: db },
  });
  assert.equal(unauthenticated.status, 401);
});

test('reauth start returns to settings with a reason when GitHub is not linked', async () => {
  const db = {
    prepare(sql) {
      return {
        bind() {
          return {
            async first() {
              if (sql.includes('FROM sessions s JOIN users')) {
                return {
                  token: 'active-session',
                  expires_at: new Date(Date.now() + 86400000).toISOString(),
                  id: 42,
                  username: 'password-only-account',
                  is_owner: 0,
                  is_admin: 0,
                  mute_until: 0,
                  ban_until: 0,
                  last_active_at: Date.now(),
                  trusted: 0,
                  email: '',
                  created_at: Date.now(),
                };
              }
              if (sql.includes('FROM oauth_accounts')) return null;
              return null;
            },
          };
        },
      };
    },
  };
  const request = new Request(
    'https://fswd.wwxx.uk/api/oauth/github/start?mode=reauth&return=%2Fusers%2F42',
    { headers: { Cookie: 'sid=active-session' } },
  );
  const response = await startOAuth({ request, env: { ...env, DB: db } });
  const location = new URL(response.headers.get('Location'));

  assert.equal(response.status, 302);
  assert.equal(location.pathname, '/users/42');
  assert.equal(location.searchParams.get('reauth'), 'github_not_linked');
  assert.equal(response.headers.get('Set-Cookie'), null);
});

test('callback validates state before contacting GitHub', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('unexpected network call');
  };
  try {
    const request = new Request(
      'https://fswd.wwxx.uk/api/oauth/github/callback?code=code&state=' + 'b'.repeat(64),
      { headers: { Cookie: '__Host-fw_github_oauth=' + validState + '.%2F' } },
    );
    const response = await finishOAuth({ request, env: { ...env, DB: makeDb().db } });
    const location = new URL(response.headers.get('Location'));
    assert.equal(response.status, 302);
    assert.equal(location.searchParams.get('oauth'), 'github_state');
    assert.match(
      response.headers.get('Set-Cookie'),
      /__Host-fw_github_oauth=; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=0/,
    );
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('callback rejects a malformed state before contacting GitHub', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('unexpected network call');
  };
  try {
    const request = new Request(
      'https://fswd.wwxx.uk/api/oauth/github/callback?code=code&state=invalid',
      { headers: { Cookie: '__Host-fw_github_oauth=' + validState + '.%2F' } },
    );
    const response = await finishOAuth({ request, env: { ...env, DB: makeDb().db } });
    assert.equal(new URL(response.headers.get('Location')).searchParams.get('oauth'), 'github_state');
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('login does not silently create an unregistered Facesworld account', async () => {
  const originalFetch = globalThis.fetch;
  const { db, state } = makeDb();
  let fetchCount = 0;
  const responses = [
    Response.json({ access_token: 'one-time-token' }),
    Response.json({ id: 98765, login: 'login-only-user' }),
  ];
  globalThis.fetch = async () => {
    fetchCount++;
    return responses.shift();
  };
  try {
    const request = new Request(
      'https://fswd.wwxx.uk/api/oauth/github/callback?code=code&state=' + validState,
      { headers: { Cookie: '__Host-fw_github_oauth=' + validState + '.%2F.login' } },
    );
    const response = await finishOAuth({ request, env: { ...env, DB: db } });

    assert.equal(
      new URL(response.headers.get('Location')).searchParams.get('oauth'),
      'github_not_registered',
    );
    assert.equal(fetchCount, 2);
    assert.equal(state.batches.length, 0);
    assert.equal(state.sessionInserted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('verified GitHub email is added for a new account without linking by email', async () => {
  const originalFetch = globalThis.fetch;
  const { db, state } = makeDb();
  const responses = [
    Response.json({ access_token: 'one-time-token' }),
    Response.json({ id: 12345, login: 'sample-user' }),
    Response.json([
      { email: 'unverified@example.com', primary: false, verified: false },
      { email: 'verified@example.com', primary: true, verified: true },
    ]),
  ];
  globalThis.fetch = async () => responses.shift();
  try {
    const request = new Request(
      'https://fswd.wwxx.uk/api/oauth/github/callback?code=code&state=' + validState,
      { headers: { Cookie: '__Host-fw_github_oauth=' + validState + '.%2Fregions.html%3Fx%3D1.register' } },
    );
    const response = await finishOAuth({ request, env: { ...env, DB: db } });
    const location = new URL(response.headers.get('Location'));
    const cookies = response.headers.get('Set-Cookie') || '';

    assert.equal(response.status, 302);
    assert.equal(location.pathname, '/regions.html');
    assert.equal(location.search, '?x=1');
    assert.match(cookies, /sid=/);
    assert.match(cookies, /__Host-fw_github_oauth=/);
    assert.equal(state.sessionInserted, true);
    assert.equal(state.batches.length, 1);
    const batchSql = state.batches[0];
    assert.equal(batchSql.length, 3);
    assert.match(batchSql[2].sql || '', /user_emails/);
    assert.equal(batchSql[2].values[0], 'verified@example.com');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('an email already used by another Facesworld user is not auto-linked or duplicated', async () => {
  const originalFetch = globalThis.fetch;
  const { db, state } = makeDb({ emailAlreadyUsed: true });
  const responses = [
    Response.json({ access_token: 'one-time-token' }),
    Response.json({ id: 54321, login: 'another-user' }),
    Response.json([{ email: 'already-used@example.com', primary: true, verified: true }]),
  ];
  globalThis.fetch = async () => responses.shift();
  try {
    const request = new Request(
      'https://fswd.wwxx.uk/api/oauth/github/callback?code=code&state=' + validState,
      { headers: { Cookie: '__Host-fw_github_oauth=' + validState + '.%2F.register' } },
    );
    const response = await finishOAuth({ request, env: { ...env, DB: db } });

    assert.equal(
      new URL(response.headers.get('Location')).searchParams.get('oauth'),
      'github_email_in_use',
    );
    assert.equal(state.batches.length, 0);
    assert.equal(state.sessionInserted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GitHub reauth rotates only the active account session', async () => {
  const originalFetch = globalThis.fetch;
  const { db, state } = makeReauthDb(42);
  const responses = [
    Response.json({ access_token: 'one-time-token' }),
    Response.json({ id: 76543, login: 'account-owner' }),
  ];
  globalThis.fetch = async () => responses.shift();
  try {
    const returnPath = '/users/42?tab=settings';
    const oauthCookie = encodeURIComponent(
      validState + '.' + encodeURIComponent(returnPath) + '.reauth:42',
    );
    const request = new Request(
      'https://fswd.wwxx.uk/api/oauth/github/callback?code=code&state=' + validState,
      {
        headers: {
          Cookie: 'sid=active-session; __Host-fw_github_oauth=' + oauthCookie,
        },
      },
    );
    const response = await finishOAuth({ request, env: { ...env, DB: db } });
    const location = new URL(response.headers.get('Location'));

    assert.equal(response.status, 302);
    assert.equal(location.pathname, '/users/42');
    assert.equal(location.searchParams.get('tab'), 'settings');
    assert.equal(location.searchParams.get('reauth'), 'success');
    assert.match(response.headers.get('Set-Cookie'), /sid=/);
    assert.equal(state.sessionRotated, true);
    assert.equal(state.sessionParams[3], 'active-session');
    assert.equal(state.sessionParams[4], 42);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GitHub reauth rejects a different linked Facesworld account', async () => {
  const originalFetch = globalThis.fetch;
  const { db, state } = makeReauthDb(99);
  const responses = [
    Response.json({ access_token: 'one-time-token' }),
    Response.json({ id: 76543, login: 'different-account' }),
  ];
  globalThis.fetch = async () => responses.shift();
  try {
    const returnPath = '/users/42';
    const oauthCookie = encodeURIComponent(
      validState + '.' + encodeURIComponent(returnPath) + '.reauth:42',
    );
    const request = new Request(
      'https://fswd.wwxx.uk/api/oauth/github/callback?code=code&state=' + validState,
      {
        headers: {
          Cookie: 'sid=active-session; __Host-fw_github_oauth=' + oauthCookie,
        },
      },
    );
    const response = await finishOAuth({ request, env: { ...env, DB: db } });

    assert.equal(new URL(response.headers.get('Location')).searchParams.get('reauth'), 'failed');
    assert.equal(state.sessionRotated, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
