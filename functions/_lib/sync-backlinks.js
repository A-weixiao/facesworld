// functions/_lib/sync-backlinks.js
import { getFileRaw, putFile, commitMultipleFiles } from './github.js';

// 辅助函数：将路径去掉开头的斜杠和扩展名
function normalize(p) {
  return String(p || '')
    .replace(/^\//, '')
    .replace(/\.(html?|md)$/i, '');
}

export async function syncBacklinksAfterMove(token, _env, oldPath, newPath) {
  const raw = await getFileRaw(token, 'json/backlinks.json');
  if (!raw) return { count: 0 };

  let backlinksData;
  try {
    backlinksData = JSON.parse(raw);
  } catch (e) {
    return { count: 0 };
  }

  const oldFullTarget = '/' + oldPath.replace(/^\//, '');
  const references = backlinksData[oldFullTarget] || [];

  if (references.length === 0) return { count: 0 };

  const oldBase = normalize(oldPath);
  const newBase = normalize(newPath);

  const regexMDDouble = new RegExp(
    `\\[\\[${oldBase.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')}(\\|[^\\]]+)?\\]\\]`,
    'g',
  );
  const regexMDLink = new RegExp(
    `\\]\\(\\/${oldBase.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')}(?:\\.html?)?\\)`,
    'g',
  );
  const regexHTMLLink = new RegExp(
    `(["'])\\/${oldBase.replace(/[/\\^\\$*+?.()|[\]{}]/g, '\\$&')}(?:\\.html?)?(["'])`,
    'g',
  );

  // 用来收集所有需要提交的文件
  const filesToCommit = [];

  // 1. 并发读取所有引用的源文件并计算替换内容
  // 由于只是 GET 请求，并发读取速度很快，不会触发限流
  const fetchPromises = references.map(async (ref) => {
    const srcPath = ref.path.replace(/^\//, '');
    try {
      const content = await getFileRaw(token, srcPath);
      if (!content) return null;

      let newContent = content;
      newContent = newContent.replace(regexMDDouble, `[[${newBase}$1]]`);
      newContent = newContent.replace(regexMDLink, `](/${newBase})`);
      newContent = newContent.replace(regexHTMLLink, `$1/${newBase}$2`);

      // 如果有变化，加入待提交队列
      if (newContent !== content) {
        return { path: srcPath, content: newContent };
      }
    } catch (e) {
      console.warn(`[sync-backlinks] 读取源文件失败: ${srcPath}`, e.message);
    }
    return null;
  });

  const results = await Promise.all(fetchPromises);

  // 过滤掉 null（未修改或读取失败的）
  results.forEach((res) => {
    if (res) filesToCommit.push(res);
  });

  if (filesToCommit.length === 0) {
    return { count: 0 };
  }

  // 2. 批量原子提交（只产生一个 commit）
  try {
    const commitSha = await commitMultipleFiles(
      token,
      filesToCommit,
      `Auto-fix links: ${oldBase} → ${newBase} (${filesToCommit.length} files)`,
    );
    console.log(
      `[sync-backlinks] 成功批量修复 ${filesToCommit.length} 个文件，Commit SHA: ${commitSha}`,
    );
    return { count: filesToCommit.length };
  } catch (e) {
    console.error(`[sync-backlinks] 批量提交失败:`, e.message);
    return { count: 0 };
  }
}
