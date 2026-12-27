import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequest } from '../../functions/api/account/send-email-code.js';

test('binding email verification codes requires an authenticated account', async () => {
  const request = new Request('https://fswd.wwxx.uk/api/account/send-email-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'target@example.com', purpose: 'bind' }),
  });
  const response = await onRequest({ request, env: {} });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: '请先登录' });
});
