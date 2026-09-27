// ==============================================================
// functions/_lib/page-rename.js
// 页面路径重命名的公共逻辑
//
//  用途：
//    · publishDraft 发布后，把 trimmed-xxx.html 降级为 old-xxx.html
//    · 其他需要改 path 的场景
//
//  注意：move-page.js 有自己的同名 helper —— 出于"不动已工作代码"原则，
//        两边暂时不合并。将来可以统一。
// ==============================================================

import {
  getFileMeta, getFileRaw, putFile, deleteFile, safeUpdate
} from './github.js';
import { formatJsonArray } from './auth.js';

const LIST_NAMES_FILE = 'list-names.json';
const MAX_CASCADE = 20;

// ============================================================
//  下推规则
//    trimmed-xxx.html   → old-xxx.html
//    old-xxx.html       → old-old-xxx.html
//    old-old-xxx.html   → old-old-old-xxx.html
//    xxx.html           → old-xxx.html
// ============================================================
export function pushDownName(path) {
  var slashIdx = path.lastIndexOf('/');
  var dir = slashIdx >= 0 ? path.slice(0, slashIdx + 1) : '';
  var name = slashIdx >= 0 ? path.slice(slashIdx + 1) : path;

  var m = name.match(/^trimmed-(.+)\.(html?)$/i);
  if (m) {
    return dir + 'old-' + m[1] + '.' + m[2];
  }

  return dir + 'old-' + name;
}

// ============================================================
//  探测级联链
//    返回 [{from, to}, ...] 从浅到深
//    最深的那条的 to 是空位
// ============================================================
export async function findCascadeMoves(token, path) {
  var moves = [];
  var current = path;

  while (true) {
    var meta = await getFileMeta(token, current);
    if (!meta) break;
    var next = pushDownName(current);
    moves.push({ from: current, to: next });
    current = next;

    if (moves.length >= MAX_CASCADE) {
      throw new Error('级联层数超过 ' + MAX_CASCADE + ' 层，可能有异常');
    }
  }

  return moves;
}

// ============================================================
//  GitHub 文件重命名
// ============================================================
export async function renamePageFile(token, from, to) {
  var content = await getFileRaw(token, from);
  if (content === null) throw new Error('源文件不存在：' + from);

  await putFile(token, to, content, 'Cascade rename: ' + from + ' → ' + to);

  var meta = await getFileMeta(token, from);
  if (meta) {
    await deleteFile(token, from, 'Cascade remove: ' + from, meta.sha);
  }
}

// ============================================================
//  D1 里同步改 path —— 评论 / 评分 跟着走
// ============================================================
export async function renamePageInD1(env, from, to) {
  var fromFull = '/' + from;
  var toFull = '/' + to;

  await env.DB.batch([
    env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE forum_comments SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_ratings SET path = ? WHERE path = ?').bind(toFull, fromFull)
  ]);
}

// ============================================================
//  list-names.json 同步（失败不阻断）
// ============================================================
export async function renameInListNames(token, from, to) {
  try {
    await safeUpdate(
      token,
      LIST_NAMES_FILE,
      function (arr) {
        if (!Array.isArray(arr)) return arr;
        var oldKey = '/' + from;
        var newKey = '/' + to;
        var changed = false;
        for (var i = 0; i < arr.length; i++) {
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

// ============================================================
//  高层封装：把 path 空出来（级联下推）
//    返回 { count } —— 下推了几个
// ============================================================
export async function cascadePushDown(token, env, path) {
  var moves = await findCascadeMoves(token, path);

  //  从最深往最浅执行 —— 保证每步目标位是空的
  for (var i = moves.length - 1; i >= 0; i--) {
    var mv = moves[i];
    await renamePageFile(token, mv.from, mv.to);
    await renamePageInD1(env, mv.from, mv.to);
    await renameInListNames(token, mv.from, mv.to);
  }

  return { count: moves.length };
}

// ============================================================
//  单文件重命名（用于 trimmed-xxx → old-xxx）
//    前提：目标位已被空出（调用方负责先 cascadePushDown）
// ============================================================
export async function renameSinglePage(token, env, from, to) {
  await renamePageFile(token, from, to);
  await renamePageInD1(env, from, to);
  await renameInListNames(token, from, to);
}