// GET /api/meta/static-assets —— 列出 css/ 与 js/ 目录下的静态资源
// 权限：登录用户
// 用途：VS Code 扩展的"创建本地开发目录"功能从此接口获取可下载
//       文件清单

import { json } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, listDir } from '../../_lib/github.js';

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
          // git blob SHA。VS Code 扩展的"检查云端更新"会自己算本地文件的
          // git blob SHA（sha1("blob " + len + "\0" + 内容)）再和这个比，
          // 两边算法一致，所以能直接比对。
          //
          // 这里原先没有返回 sha，扩展那侧 `localSha !== f.sha` 就恒为真
          // —— "检查更新"永远报告每个文件都有更新，功能等于坏的。
          sha: f.sha || '',
        }));
    };

    return json({
      css: formatFiles(cssList, 'css'),
      js: formatFiles(jsList, 'js'),
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
