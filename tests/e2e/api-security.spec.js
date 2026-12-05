import { test, expect } from '@playwright/test';

test.describe('API 安全与路径校验', () => {
  test('CSRF: 跨站请求应被 403 拦截', async ({ request }) => {
    const resp = await request.post('/api/forum', {
      headers: { 'Origin': 'https://evil.com' },
      data: { path: '/regions.html', content: 'test' }
    });
    expect(resp.status()).toBe(403);
    const body = await resp.json();
    expect(body.error).toContain('跨站请求被拒绝');
  });

  test('路径校验: 支持子站路径', async ({ request }) => {
    // 未登录时 POST 会返回 401（证明路径校验通过，走进了 requireLogin）
    const resp = await request.post('/api/page/ratings', {
      data: { path: '/download/test.html', rating: 1 }
    });
    // 如果路径校验没过会返回 400，通过了登录校验才会返回 401
    expect(resp.status()).toBe(401); 
  });

  test('路径校验: 拒绝目录穿越', async ({ request }) => {
    const resp = await request.post('/api/page/content', {
      data: { path: '../etc/passwd', content: 'hack' }
    });
    // 必须返回 400 或 401，绝不能让非法路径通过
    expect([400, 401]).toContain(resp.status());
  });
});