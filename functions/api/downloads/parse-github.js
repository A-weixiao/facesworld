// POST /api/downloads/parse-github  { repo_url }
// 检查仓库是否包含 README、LICENSE、CHANGELOG
import { json, requireOwner, readJsonBody } from '../../_lib/auth.js';

export async function onRequestPost(context) {
  const { request } = context;
  // 仅限站长测试
  const r = await requireOwner(request, context.env);
  if (r.error) return r.error;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const repoUrl = String(b.body.repo_url || '').trim();

  // 简单解析出 owner/repo
  const match = repoUrl.match(/github\.com\/([^\/]+)\/([^\/]+)/);
  if (!match) return json({ error: '请输入合法的 GitHub 仓库地址' }, 400);

  const owner = match[1];
  const repo = match[2].replace(/\.git$/, '');

  try {
    // 请求 GitHub API 获取文件列表
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents`;
    const res = await fetch(apiUrl, {
      headers: { 'User-Agent': 'Face-s-World-Wiki' },
    });

    if (!res.ok) {
      if (res.status === 404) return json({ error: '仓库不存在或为私有' }, 404);
      return json({ error: '请求 GitHub API 失败，请稍后再试' }, 500);
    }

    const files = await res.json();
    const fileNames = files.map((f) => f.name.toLowerCase());

    const hasReadme = fileNames.some((n) => n.startsWith('readme'));
    const hasLicense = fileNames.some((n) => n.startsWith('license') || n.startsWith('licence'));
    const hasChangelog = fileNames.some((n) => n.startsWith('changelog'));

    const missing = [];
    if (!hasReadme) missing.push('README（介绍）');
    if (!hasLicense) missing.push('LICENSE（许可证）');
    if (!hasChangelog) missing.push('CHANGELOG（更新日志）');

    if (missing.length > 0) {
      return json(
        {
          error: '仓库缺少必要的规范文件',
          missing: missing,
        },
        422,
      );
    }

    // 验证通过
    return json({ success: true, owner, repo });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// Pages 兼容入口。
//
// 背景：本站在当前部署形态下，只导出 onRequestPost 的路由不会被注册
// （实测 POST 返回 404）；导出 onRequest 的路由正常。
//
// 因此统一用 onRequest 承接，直接转发给 onRequestPost。这里刻意不做
// 方法判断：此前加过"非 POST 返回 405"的分支，但 context.request.method
// 在该运行时下未能稳定取到，导致所有写请求被误判成 405（全站写操作
// 不可用）。直接转发则不存在这个风险——GET 进入处理器后会因请求体为空
// 返回 400，没有任何副作用。
export async function onRequest(context) {
  return onRequestPost(context);
}
