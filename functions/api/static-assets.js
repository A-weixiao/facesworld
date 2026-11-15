// GET /api/static-assets —— 列出 css/ 与 js/ 目录下的静态资源
// 权限：登录用户
// 用途：VS Code 扩展的"创建本地开发目录"功能从此接口获取可下载
//       文件清单

import { json } from '../_lib/auth.js';
import { getInstallationToken, listDir } from '../_lib/github.js';

export async function onRequestGet(context) {
  const { env } = context;
  try {
    const token = await getInstallationToken(env);

    // 并行拉取 css 与 js 目录。任一目录不存在时降级为空数组，
    // 不影响另一目录的结果。
    const [cssList, jsList] = await Promise.all([
      listDir(token, 'css').catch(() => []),
      listDir(token, 'js').catch(() => []),
    ]);

    const formatFiles = (list, prefix) => {
      if (!Array.isArray(list)) return [];
      return list
        .filter((f) => f.type === 'file')
        .map((f) => ({
          name: f.name,
          path: `/${prefix}/${f.name}`,
          size: f.size,
        }));
    };

    return json({
      css: formatFiles(cssList, 'css'),
      js: formatFiles(jsList, 'js'),
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}
