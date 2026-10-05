// 页面路径重命名的公共逻辑
// 使用方：
//   publish-draft.js — 发布后把 trimmed-xxx.html 降级为 old-xxx.html
//   move-page.js     — 移动页面时的级联下推与回滚

import {
  getFileMeta, getFileRaw, putFile, deleteFile, safeUpdate
} from './github.js';
import { formatJsonArray } from './auth.js';

const LIST_NAMES_FILE = 'json/list-names.json';
const MAX_CASCADE = 20;

// 下推规则：
//   trimmed-xxx.html   → old-xxx.html
//   old-xxx.html       → old-old-xxx.html
//   old-old-xxx.html   → old-old-old-xxx.html
//   xxx.html           → old-xxx.html
export function pushDownName(path) {
  const slashIdx = path.lastIndexOf('/');
  const dir = slashIdx >= 0 ? path.slice(0, slashIdx + 1) : '';
  const name = slashIdx >= 0 ? path.slice(slashIdx + 1) : path;

  const m = name.match(/^trimmed-(.+)\.(html?)$/i);
  if (m) {
    return dir + 'old-' + m[1] + '.' + m[2];
  }

  return dir + 'old-' + name;
}

// 探测级联链，返回 [{from, to}, ...] 从浅到深
// 最深那条的 to 是空位
export async function findCascadeMoves(token, path) {
  const moves = [];
  let current = path;

  while (true) {
    const meta = await getFileMeta(token, current);
    if (!meta) break;
    const next = pushDownName(current);
    moves.push({ from: current, to: next });
    current = next;

    if (moves.length >= MAX_CASCADE) {
      throw new Error('级联层数超过 ' + MAX_CASCADE + ' 层，可能有异常');
    }
  }

  return moves;
}

export async function renamePageFile(token, from, to) {
  const content = await getFileRaw(token, from);
  if (content === null) throw new Error('源文件不存在：' + from);

  await putFile(token, to, content, 'Cascade rename: ' + from + ' → ' + to);

  const meta = await getFileMeta(token, from);
  if (meta) {
    await deleteFile(token, from, 'Cascade remove: ' + from, meta.sha);
  }
}

// D1 里同步改 path —— 评论 / 评分 跟着走
export async function renamePageInD1(env, from, to) {
  const fromFull = '/' + from;
  const toFull = '/' + to;

  await env.DB.batch([
    env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE forum_comments SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_ratings SET path = ? WHERE path = ?').bind(toFull, fromFull)
  ]);
}

// list-names.json 同步；失败不阻断
export async function renameInListNames(token, from, to) {
  try {
    await safeUpdate(
      token,
      LIST_NAMES_FILE,
      function(arr) {
        if (!Array.isArray(arr)) return arr;
        const oldKey = '/' + from;
        const newKey = '/' + to;
        let changed = false;
        for (let i = 0; i < arr.length; i++) {
          if (arr[i] && arr[i].path === oldKey) {
            arr[i].path = newKey;
            changed = true;
          }
        }
        return changed ? formatJsonArray(arr) : null;
      },
      'Cascade rename: ' + from + ' → ' + to
    );
  } catch (e) {
    console.warn('[page-rename] list-names 更新失败:', e.message);
  }
}

// 高层封装：把 path 空出来（级联下推），返回 { count }
export async function cascadePushDown(token, env, path) {
  const moves = await findCascadeMoves(token, path);

  // 从最深往最浅执行 —— 保证每步目标位是空的
  for (let i = moves.length - 1; i >= 0; i--) {
    const mv = moves[i];
    await renamePageFile(token, mv.from, mv.to);
    await renamePageInD1(env, mv.from, mv.to);
    await renameInListNames(token, mv.from, mv.to);
  }

  return { count: moves.length };
}

// 单文件重命名（用于 trimmed-xxx → old-xxx）
// 前提：目标位已被调用方 cascadePushDown 空出
export async function renameSinglePage(token, env, from, to) {
  await renamePageFile(token, from, to);
  await renamePageInD1(env, from, to);
  await renameInListNames(token, from, to);
}