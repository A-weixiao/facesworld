import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyAccountReauthentication } from '../../functions/_lib/account-reauth.js';
import { hashPassword } from '../../functions/_lib/auth.js';
import { onRequest as bindEmail } from '../../functions/api/account/bind-email.js';
import {
  onRequestDelete as deleteEmail,
  onRequestPost as bindUserEmail,
} from '../../functions/api/account/user-emails.js';

const userId = 7;
const currentPassword = 'correct horse battery staple';
const salt = '0123456789abcdef0123456789abcdef';

function makeAuthDb(options) {
  const state = options || {};
  return {
    prepare(sql) {
      const statement = {
        bind() {
          return statement;
        },
        async first() {
          if (sql.includes('FROM users WHERE id = ?')) {
            return { password_hash: state.passwordHash, password_salt: salt };
          }
          if (sql.includes('SELECT created_at FROM sessions')) {
            return state.sessionCreatedAt ? { created_at: state.sessionCreatedAt } : null;
          }
          if (sql.includes('FROM sessions s JOIN users')) {
            return {
              token: 'session-token',
              expires_at: new Date(Date.now() + 86400000).toISOString(),
              id: userId,
              username: 'sample',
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
          if (sql.includes('INSERT INTO rate_limit')) return { count: 1 };
          if (sql.includes('SELECT email FROM user_emails')) return null;
          return null;
        },
      };
      return statement;
    },
  };
}

function requestWithCookie(url, method, body) {
  return new Request(url, {
    method,
    headers: {
      Cookie: 'sid=session-token',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

test('correct current password reauthenticates an old session', async () => {
  const passwordHash = await hashPassword(currentPassword, salt);
  const db = makeAuthDb({
    passwordHash,
    sessionCreatedAt: Date.now() - 60 * 60 * 1000,
  });
  const result = await verifyAccountReauthentication(
    requestWithCookie('https://fswd.wwxx.uk/api/account/user-emails', 'POST', {}),
    { DB: db },
    userId,
    currentPassword,
  );

  assert.deepEqual(result, { ok: true });
});

test('a wrong password is rejected even when the session is recent', async () => {
  const passwordHash = await hashPassword(currentPassword, salt);
  const db = makeAuthDb({
    passwordHash,
    sessionCreatedAt: Date.now(),
  });
  const result = await verifyAccountReauthentication(
    requestWithCookie('https://fswd.wwxx.uk/api/account/user-emails', 'POST', {}),
    { DB: db },
    userId,
    'incorrect password',
  );

  assert.deepEqual(result, { ok: false, error: '当前密码错误' });
});

test('fresh sessions work without a password, but stale and future sessions do not', async () => {
  const request = requestWithCookie('https://fswd.wwxx.uk/api/account/user-emails', 'POST', {});
  const freshDb = makeAuthDb({ sessionCreatedAt: new Date(Date.now() - 9 * 60 * 1000).toISOString() });
  const staleDb = makeAuthDb({ sessionCreatedAt: Date.now() - 11 * 60 * 1000 });
  const futureDb = makeAuthDb({ sessionCreatedAt: Date.now() + 1000 });

  assert.deepEqual(
    await verifyAccountReauthentication(request, { DB: freshDb }, userId, ''),
    { ok: true },
  );
  assert.equal((await verifyAccountReauthentication(request, { DB: staleDb }, userId, '')).ok, false);
  assert.equal((await verifyAccountReauthentication(request, { DB: futureDb }, userId, '')).ok, false);
});

test('both bind endpoints and the unbind endpoint reject stale sessions without proof', async () => {
  const env = {
    DB: makeAuthDb({ sessionCreatedAt: Date.now() - 11 * 60 * 1000 }),
    EMAIL_KV: {
      async get() {
        throw new Error('verification code lookup must not run');
      },
    },
  };
  const context = (request) => ({ request, env, waitUntil() {} });

  const bindPayload = { email: 'new@example.com', code: '123456' };
  const bindResponse = await bindEmail(
    context(
      requestWithCookie(
        'https://fswd.wwxx.uk/api/account/bind-email',
        'POST',
        bindPayload,
      ),
    ),
  );
  const userEmailsResponse = await bindUserEmail(
    context(
      requestWithCookie(
        'https://fswd.wwxx.uk/api/account/user-emails',
        'POST',
        bindPayload,
      ),
    ),
  );
  const unbindResponse = await deleteEmail(
    context(
      requestWithCookie(
        'https://fswd.wwxx.uk/api/account/user-emails',
        'DELETE',
        { email: 'old@example.com' },
      ),
    ),
  );

  for (const response of [bindResponse, userEmailsResponse, unbindResponse]) {
    assert.equal(response.status, 401);
    assert.match((await response.json()).error, /身份验证已过期/);
  }
});
