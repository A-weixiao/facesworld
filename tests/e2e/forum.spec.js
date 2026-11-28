import { test, expect } from '@playwright/test';
import { uniqueSuffix, apiPost, apiDelete, cleanupDelete } from './helpers.js';

const TEST_USER = process.env.TEST_USERNAME;

test.describe('论坛评论交互', () => {
  test.skip(!TEST_USER, '需要 TEST_USERNAME');

  test('发评论 -> Markdown 渲染 -> 点赞 -> 级联删除', { tag: '@write' }, async ({ page }) => {
    const suffix = uniqueSuffix();
    const path = '/regions.html';
    let commentId = null;

    try {
      // 1. 用 API 发一条带 Markdown 的评论
      const content = `**粗体** \`code\` [链接](/) #${suffix}`;
      const r = await apiPost(page, '/api/forum', { path, content });
      expect(r.status).toBe(200);
      commentId = r.data.comment.id;

      // 2. 打开页面验证渲染
      await page.goto(`/forum.html?path=${encodeURIComponent(path)}`);
      const commentEl = page.locator(`.forum-item[data-id="${commentId}"]`);
      await expect(commentEl).toBeVisible();

      // 断言 Markdown 被正确解析成了 HTML 标签
      await expect(commentEl.locator('strong')).toHaveText('粗体');
      await expect(commentEl.locator('code')).toHaveText('code');
      await expect(commentEl.locator('a[href="/"]')).toHaveText('链接');

      // 3. 点击点赞按钮
      const likeBtn = commentEl.locator('.forum-like-btn');
      await likeBtn.click();
      
      // 等待点赞动画/状态更新
      await expect(likeBtn).toHaveClass(/liked/);
      await expect(likeBtn.locator('.forum-like-count')).toHaveText('1');

      // 4. API 删除该评论
      const del = await apiDelete(page, '/api/forum', { path, id: commentId });
      expect(del.status).toBe(200);
      commentId = null; // 删除成功，置空防止 finally 重复删

      // 5. 刷新验证消失
      await page.reload();
      await expect(page.locator(`.forum-item[data-id="${r.data.comment.id}"]`)).toHaveCount(0);

    } finally {
      if (commentId) await cleanupDelete(page, '/api/forum', { path, id: commentId });
    }
  });
});