// functions/api/static-assets.js
import { json } from '../_lib/auth.js';
import { getInstallationToken, listDir } from '../_lib/github.js';

export async function onRequestGet(context) {
  const { env } = context;
  try {
    const token = await getInstallationToken(env);
    
    // 并行获取 css 和 js 目录下的文件
    const [cssList, jsList] = await Promise.all([
      listDir(token, 'css').catch(() => []),
      listDir(token, 'js').catch(() => [])
    ]);

    const formatFiles = (list, prefix) => {
      if (!Array.isArray(list)) return [];
      return list
        .filter(f => f.type === 'file') // 只要文件，不要文件夹
        .map(f => ({
          name: f.name,
          path: `/${prefix}/${f.name}`,
          size: f.size
        }));
    };

    return json({
      css: formatFiles(cssList, 'css'),
      js: formatFiles(jsList, 'js')
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}