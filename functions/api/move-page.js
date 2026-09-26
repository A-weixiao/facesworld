// ==============================================================
// functions/api/move-page.js
// POST /api/move-page   body: { path, target: 'trimmed' | 'old' }
// 管理员投票制：满 2 票执行；站长直接执行
// 站长的页面需 allowMoveByAdmin = true 才允许管理员操作
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, getFileRaw, putFile, deleteFile, safeUpdate
} from '../_lib/github.js';
import {
  getPage, upsertPage, scheduleMirror
} from '../_lib/pages.js';

const REQUIRED_VOTES = 2;
const MOVE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function computeNewPath(srcPath, target) {
  if (srcPath.indexOf('drafts/') === 0) return null;

  var slashIdx = srcPath.lastIndexOf('/');
  var dir  = slashIdx >= 0 ? srcPath.slice(0, slashIdx + 1) : '';
  var name = slashIdx >= 0 ? srcPath.slice(slashIdx + 1) : srcPath;

  var m = name.match(/^(.+)\.(html?)$/i);
  if (!m) return null;
  var base = m[1];
  var ext  = '.' + m[2];

  var currentPrefix = '';
  if (/^old-/.test(base)) currentPrefix = 'old-';
  else if (/^trimmed-/.test(base)) currentPrefix = 'trimmed-';

  var wantedPrefix = target === 'trimmed' ? 'trimmed-' : 'old-';
  if (currentPrefix === wantedPrefix) return null;

  base = base.replace(/^(old-|trimmed-)+/, '');

  return dir + wantedPrefix + base + ext;
}

// ============================================================
//  级联下推
//    old-xxx.html       → old-old-xxx.html
//    old-old-xxx.html   → old-old-old-xxx.html
//    trimmed-xxx.html   → trimmed-trimmed-xxx.html
//    old-trimmed-xxx    → old-old-trimmed-xxx
// ============================================================
const MAX_CASCADE = 20;

function pushDownName(path) {
  var slashIdx = path.lastIndexOf('/');
  var dir = slashIdx >= 0 ? path.slice(0, slashIdx + 1) : '';
  var name = slashIdx >= 0 ? path.slice(slashIdx + 1) : path;

  //  trimmed-xxx.html → old-xxx.html
  var m = name.match(/^trimmed-(.+)\.(html?)$/i);
  if (m) {
    return dir + 'old-' + m[1] + '.' + m[2];
  }

  //  其他一律叠一层 old-
  //    old-xxx.html      → old-old-xxx.html
  //    old-old-xxx.html  → old-old-old-xxx.html
  //    xxx.html          → old-xxx.html
  return dir + 'old-' + name;
}

//  探测从 path 出发的级联链
//  返回：[{from, to}, ...] 从浅到深
async function findCascadeMoves(token, path) {
  var moves = [];
  var current = path;

  while (true) {
    var meta = await getFileMeta(token, current);
    if (!meta) break;   //  空位 → 停止
    var next = pushDownName(current);
    moves.push({ from: current, to: next });
    current = next;

    if (moves.length >= MAX_CASCADE) {
      throw new Error('级联层数超过 ' + MAX_CASCADE + ' 层，可能有异常');
    }
  }

  return moves;
}

//  重命名 GitHub 文件（读 + 写 + 删）
async function renamePageFile(token, from, to) {
  var content = await getFileRaw(token, from);
  if (content === null) throw new Error('源文件不存在：' + from);

  await putFile(token, to, content, 'Cascade rename: ' + from + ' → ' + to);

  var meta = await getFileMeta(token, from);
  if (meta) {
    await deleteFile(token, from, 'Cascade remove: ' + from, meta.sha);
  }
}

//  D1 里同步改 path
async function renamePageInD1(env, from, to) {
  var fromFull = '/' + from;
  var toFull = '/' + to;

  await env.DB.batch([
    env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE forum_comments SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_ratings SET path = ? WHERE path = ?').bind(toFull, fromFull)
  ]);
}

//  list-names.json 里的 path 同步（失败不阻断）
async function renameInListNames(token, from, to) {
  try {
    await safeUpdate(
      token,
      'list-names.json',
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
    console.warn('[cascade] list-names 更新失败:', e.message);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const caller = await env.DB.prepare(
    'SELECT is_owner, is_admin FROM users WHERE id = ?'
  ).bind(user.id).first();
  if (!caller) return json({ error: '用户不存在' }, 404);

  const isOwner = !!caller.is_owner;
  const isAdmin = !!caller.is_admin;

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const pagePath = (body.path || '').trim().replace(/^\//, '');
  const target = body.target;

  if (!pagePath || !/^[a-zA-Z0-9_\-\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (target !== 'trimmed' && target !== 'old') {
    return json({ error: 'target 必须是 trimmed 或 old' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 读 D1
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面记录' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }

    //  移动冷却：24 小时（站长例外）
    if (!isOwner && record.lastMovedAt) {
      var elapsed = Date.now() - record.lastMovedAt;
      if (elapsed < MOVE_COOLDOWN_MS) {
        var remainingMin = Math.ceil((MOVE_COOLDOWN_MS - elapsed) / 60000);
        var remainingStr = remainingMin < 60
          ? remainingMin + ' 分钟'
          : Math.ceil(remainingMin / 60) + ' 小时';
        return json({
          error: '该页面最近已被移动过，请在 ' + remainingStr + ' 后再试。'
        }, 429);
      }
    }

    //  作者本人：直接执行
    var isAuthor = record.authorId === user.id;
    if (isAuthor) {
      return await performMove(token, env, context, pagePath, target, user);
    }

    //  检查是否站长的页面
    if (record.authorId != null) {
      var targetUser = await env.DB.prepare(
        'SELECT is_owner FROM users WHERE id = ?'
      ).bind(record.authorId).first();
      if (targetUser && targetUser.is_owner && !record.allowMoveByAdmin) {
        return json({
          error: '这是站长的页面，在站长同意之前你没有权限更改。'
        }, 403);
      }
    }

    //  站长（非作者）：直接执行
    if (isOwner) {
      return await performMove(token, env, context, pagePath, target, user);
    }

    //  管理员（非作者）：投票
    if (!isAdmin) {
      return json({ error: '只有页面作者、管理员或站长可以操作' }, 403);
    }

    // 归一化投票
    if (!Array.isArray(record.moveVotes)) record.moveVotes = [];

    // 目标变了就重置
    if (record.moveVotes.length > 0 && record.moveVoteTarget !== target) {
      record.moveVotes = [];
    }

    //  一次性归一化所有字符串票 → id
    var stringVotes = record.moveVotes.filter(function (v) {
      return typeof v === 'string' && v;
    });

    var idMap = {};
    if (stringVotes.length > 0) {
      var uniqueNames = [];
      var seen = {};
      stringVotes.forEach(function (n) {
        if (!seen[n]) { seen[n] = 1; uniqueNames.push(n); }
      });
      var placeholders = uniqueNames.map(function () { return '?'; }).join(',');
      try {
        const rows = await env.DB.prepare(
          'SELECT id, username FROM users WHERE username IN (' + placeholders + ')'
        ).bind(...uniqueNames).all();
        (rows.results || []).forEach(function (r) {
          idMap[r.username] = r.id;
        });
      } catch (e) {
        console.warn('[move-page] 查询投票者 id 失败:', e.message);
      }
    }

    record.moveVotes = record.moveVotes.map(function (v) {
      if (typeof v === 'string' && idMap[v] != null) return idMap[v];
      return v;
    });

    // 判重
    function voteMatches(v, u) {
      if (typeof v === 'number') return v === u.id;
      if (typeof v === 'string') return v === u.username;
      return false;
    }

    if (record.moveVotes.some(function (v) { return voteMatches(v, user); })) {
      return json({
        error: '你已经投过票了',
        currentVotes: record.moveVotes,
        required: REQUIRED_VOTES
      }, 400);
    }

    // 记录新票
    record.moveVotes.push(user.id);
    record.moveVoteTarget = target;

    // 写回 D1
    await upsertPage(env, record);

    // 判票数
    if (record.moveVotes.length >= REQUIRED_VOTES) {
      // 达到阈值 → 执行移动
      scheduleMirror(token, env, context);  // 先把当前的投票镜像
      return await performMove(token, env, context, pagePath, target, user);
    }

    // 未达阈值
    scheduleMirror(token, env, context);
    return json({
      success: false,
      voted: true,
      currentVotes: record.moveVotes,
      required: REQUIRED_VOTES,
      message: '已记录你的同意，还需 ' + (REQUIRED_VOTES - record.moveVotes.length) + ' 位管理员同意'
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

async function performMove(token, env, context, pagePath, target, user) {
  var newPath = computeNewPath(pagePath, target);
  if (!newPath) {
    return json({ error: '无法计算目标路径（可能已在目标状态）' }, 400);
  }

  //  级联下推 —— 探测链
  var cascadeMoves;
  try {
    cascadeMoves = await findCascadeMoves(token, newPath);
  } catch (e) {
    return json({ error: '探测目标路径失败：' + e.message }, 500);
  }

  //  从最深往最浅推 —— 保证每一步的目标位都是空的
  for (var ci = cascadeMoves.length - 1; ci >= 0; ci--) {
    var mv = cascadeMoves[ci];
    try {
      await renamePageFile(token, mv.from, mv.to);
      await renamePageInD1(env, mv.from, mv.to);
      await renameInListNames(token, mv.from, mv.to);
    } catch (e) {
      return json({
        error: '级联重命名失败（' + mv.from + ' → ' + mv.to + '）：' + e.message +
               '\n\n已成功重命名 ' + (cascadeMoves.length - 1 - ci) + ' 个文件，' +
               '剩余 ' + (ci + 1) + ' 个可能残留。',
        cascadeDone: cascadeMoves.length - 1 - ci,
        cascadeTotal: cascadeMoves.length
      }, 500);
    }
  }

  //  主文件移动
  const srcMeta = await getFileMeta(token, pagePath);
  if (!srcMeta) return json({ error: '源文件不存在' }, 404);
  const srcContent = await getFileRaw(token, pagePath);
  if (srcContent === null) return json({ error: '源文件读取失败' }, 404);

  //  目标已存在：
  //    · 内容完全相同 → 上次移动的残留（D1 batch 失败留下的），跳过写文件
  //    · 内容不同 → 拒绝，防止覆盖别人的文件
  //
  //  ⚠️ 不能用"内容相同也带 sha 覆盖写"的方案 ——
  //     GitHub Contents API 对"内容未变化"的提交可能返回
  //     422 "No changes to commit"，而 read422Body 的 conflict
  //     正则匹配不到它，会被抛成普通 Error 返回 500。
  //     正确做法是：内容一致就跳过 putFile。
  var fileAlreadyAtTarget = false;
  if (targetMeta) {
    var targetContent;
    try {
      targetContent = await getFileRaw(token, newPath);
    } catch (e) {
      //  网络抖动更接近 500 而不是 409
      return json({ error: '目标文件读取失败，请重试' }, 500);
    }

    if (targetContent === null) {
      //  文件在 getFileMeta 和 getFileRaw 之间被删了
      //  视为"目标不存在"，继续走正常创建流程
      fileAlreadyAtTarget = false;
    } else if (targetContent === srcContent) {
      fileAlreadyAtTarget = true;
    } else {
      return json({ error: '目标文件 ' + newPath + ' 已存在且内容不同' }, 409);
    }
  }

  // 1) 写新文件 —— 只在目标不存在（或不是残留）时
  if (!fileAlreadyAtTarget) {
    try {
      await putFile(
        token,
        newPath,
        srcContent,
        'Move: ' + pagePath + ' → ' + newPath + ' (by ' + user.username + ')'
      );
    } catch (e) {
      if (e && e.name === 'ConflictError') {
        return json({ error: '目标文件已被修改，请刷新重试' }, 409);
      }
      throw e;
    }
  }

  // 2) 改 D1 记录 —— 用 batch 保证原子性
  const rec = await getPage(env, pagePath);
  if (!rec) {
    return json({ error: '页面记录消失' }, 500);
  }

  // 改 path
  rec.path = '/' + newPath;

  // 改 tags
  if (!Array.isArray(rec.tags)) rec.tags = [];
  rec.tags = rec.tags.filter(function (t) {
    return t !== '保留页' && t !== '旧页面';
  });
  if (target === 'trimmed') rec.tags.push('保留页');
  else rec.tags.push('旧页面');

  // 记录移动时间
  rec.lastMovedAt = Date.now();

  // 清空投票
  rec.moveVotes = [];
  rec.moveVoteTarget = null;
  rec.allowMoveByAdmin = false;

  //  用 renamePage 单条 UPDATE 改 path，再用第二条 UPDATE 更新其他字段
  //    · renamePage 是 `UPDATE pages SET path = ? WHERE path = ?`，单条 SQL 原子
  //    · 其他字段用 upsertPage 会 INSERT OR REPLACE 新行 —— 会留下旧行
  //    · 用两条 UPDATE 更准确
  const oldFull = '/' + pagePath;
  const newFull = '/' + newPath;

  await env.DB.batch([
    // 1. 改 path（原子）
    env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?')
      .bind(newFull, oldFull),
    // 2. 更新其他字段（path 已经是新值）
    env.DB.prepare(
      'UPDATE pages SET title = ?, tags = ?, co_authors = ?, ' +
      'move_votes = ?, move_vote_target = ?, allow_move_by_admin = ?, ' +
      'last_moved_at = ? WHERE path = ?'
    ).bind(
      rec.title || '',
      JSON.stringify(rec.tags || []),
      JSON.stringify(rec.coAuthors || []),
      JSON.stringify(rec.moveVotes || []),
      rec.moveVoteTarget || null,
      rec.allowMoveByAdmin ? 1 : 0,
      rec.lastMovedAt || 0,
      newFull
    ),
    // 3. 迁移评论
    env.DB.prepare('UPDATE forum_comments SET path = ? WHERE path = ?')
      .bind(newFull, oldFull),
    // 4. 迁移评分
    env.DB.prepare('UPDATE page_ratings SET path = ? WHERE path = ?')
      .bind(newFull, oldFull)
  ]);

  // 3) 删旧文件
  //   ⚠️ 已知局限：这步失败会留下孤儿 HTML 文件（内容和目标文件相同）。
  //      不影响功能，只占空间。失败概率远低于 D1 batch 失败。
  try {
    await deleteFile(token, pagePath, 'Move: remove ' + pagePath, srcMeta.sha);
  } catch (e) {
    console.warn('[move-page] 旧文件删除失败:', pagePath, e.message);
  }

  // 4) 同步 list-names.json
  var namesSynced = true;
  var namesSyncError = null;
  try {
    await safeUpdate(
      token,
      'list-names.json',
      function(arr) {
        if (!Array.isArray(arr)) return arr;
        var oldKey = '/' + pagePath;
        var newKey = '/' + newPath;
        var changed = false;
        for (var i = 0; i < arr.length; i++) {
          if (arr[i] && arr[i].path === oldKey) {
            arr[i].path = newKey;
            changed = true;
          }
        }
        return changed ? formatJsonArray(arr) : null;
      },
      'Rename list-name: ' + pagePath + ' → ' + newPath
    );
  } catch (e) {
    namesSynced = false;
    namesSyncError = e.message || String(e);
    console.warn('[move-page] list-names.json 同步失败:', namesSyncError);
  }

  // 5) 异步镜像 pages.json
  scheduleMirror(token, env, context);

  // 6) 重算反链
  if (context && typeof context.waitUntil === 'function') {
    context.waitUntil(
      (async function () {
        try {
          const { rebuildBacklinks } = await import('../_lib/backlinks.js');
          await rebuildBacklinks(token, env);
        } catch (e) {
          console.error('[move-page] 反链重算失败:', e.message);
        }
      })()
    );
  }

  return json({
    success: true,
    from: pagePath,
    to: newPath,
    target: target,
    namesSynced: namesSynced,
    namesSyncError: namesSyncError
  });
}