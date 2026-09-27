// POST /api/move-page  { path, target: 'trimmed' | 'old' }
// 管理员投票制：满 2 票执行；站长直接执行
// 站长的页面需 allowMoveByAdmin = true 才允许管理员操作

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

  const slashIdx = srcPath.lastIndexOf('/');
  const dir  = slashIdx >= 0 ? srcPath.slice(0, slashIdx + 1) : '';
  const name = slashIdx >= 0 ? srcPath.slice(slashIdx + 1) : srcPath;

  const m = name.match(/^(.+)\.(html?)$/i);
  if (!m) return null;
  let base = m[1];
  const ext  = '.' + m[2];

  let currentPrefix = '';
  if (/^old-/.test(base)) currentPrefix = 'old-';
  else if (/^trimmed-/.test(base)) currentPrefix = 'trimmed-';

  const wantedPrefix = target === 'trimmed' ? 'trimmed-' : 'old-';
  if (currentPrefix === wantedPrefix) return null;

  base = base.replace(/^(old-|trimmed-)+/, '');

  return dir + wantedPrefix + base + ext;
}

// 级联下推：
//   old-xxx.html       → old-old-xxx.html
//   old-old-xxx.html   → old-old-old-xxx.html
//   trimmed-xxx.html   → trimmed-trimmed-xxx.html
//   old-trimmed-xxx    → old-old-trimmed-xxx
const MAX_CASCADE = 20;

function pushDownName(path) {
  const slashIdx = path.lastIndexOf('/');
  const dir = slashIdx >= 0 ? path.slice(0, slashIdx + 1) : '';
  const name = slashIdx >= 0 ? path.slice(slashIdx + 1) : path;

  // trimmed-xxx.html → old-xxx.html
  const m = name.match(/^trimmed-(.+)\.(html?)$/i);
  if (m) {
    return dir + 'old-' + m[1] + '.' + m[2];
  }

  // 其他一律叠一层 old-
  return dir + 'old-' + name;
}

// 探测从 path 出发的级联链，返回 [{from, to}, ...] 从浅到深
async function findCascadeMoves(token, path) {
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

async function renamePageFile(token, from, to) {
  const content = await getFileRaw(token, from);
  if (content === null) throw new Error('源文件不存在：' + from);

  await putFile(token, to, content, 'Cascade rename: ' + from + ' → ' + to);

  const meta = await getFileMeta(token, from);
  if (meta) {
    await deleteFile(token, from, 'Cascade remove: ' + from, meta.sha);
  }
}

async function renamePageInD1(env, from, to) {
  const fromFull = '/' + from;
  const toFull = '/' + to;

  await env.DB.batch([
    env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE forum_comments SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_ratings SET path = ? WHERE path = ?').bind(toFull, fromFull)
  ]);
}

async function renameInListNames(token, from, to) {
  try {
    await safeUpdate(
      token,
      'list-names.json',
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

    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面记录' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }

    // 移动冷却 24 小时（站长例外）
    if (!isOwner && record.lastMovedAt) {
      const elapsed = Date.now() - record.lastMovedAt;
      if (elapsed < MOVE_COOLDOWN_MS) {
        const remainingMin = Math.ceil((MOVE_COOLDOWN_MS - elapsed) / 60000);
        const remainingStr = remainingMin < 60
          ? remainingMin + ' 分钟'
          : Math.ceil(remainingMin / 60) + ' 小时';
        return json({
          error: '该页面最近已被移动过，请在 ' + remainingStr + ' 后再试。'
        }, 429);
      }
    }

    // 作者本人直接执行
    const isAuthor = record.authorId === user.id;
    if (isAuthor) {
      return await performMove(token, env, context, pagePath, target, user);
    }

    // 站长的页面：未授权时管理员不能动
    if (record.authorId != null) {
      const targetUser = await env.DB.prepare(
        'SELECT is_owner FROM users WHERE id = ?'
      ).bind(record.authorId).first();
      if (targetUser && targetUser.is_owner && !record.allowMoveByAdmin) {
        return json({
          error: '这是站长的页面，在站长同意之前你没有权限更改。'
        }, 403);
      }
    }

    // 站长（非作者）：直接执行
    if (isOwner) {
      return await performMove(token, env, context, pagePath, target, user);
    }

    // 管理员（非作者）：投票
    if (!isAdmin) {
      return json({ error: '只有页面作者、管理员或站长可以操作' }, 403);
    }

    if (!Array.isArray(record.moveVotes)) record.moveVotes = [];

    // 目标变了就重置
    if (record.moveVotes.length > 0 && record.moveVoteTarget !== target) {
      record.moveVotes = [];
    }

    // 一次性归一化字符串票 → id（旧数据兼容）
    const stringVotes = record.moveVotes.filter(function(v) {
      return typeof v === 'string' && v;
    });

    const idMap = {};
    if (stringVotes.length > 0) {
      const uniqueNames = [];
      const seen = {};
      stringVotes.forEach(function(n) {
        if (!seen[n]) { seen[n] = 1; uniqueNames.push(n); }
      });
      const placeholders = uniqueNames.map(function() { return '?'; }).join(',');
      try {
        const rows = await env.DB.prepare(
          'SELECT id, username FROM users WHERE username IN (' + placeholders + ')'
        ).bind(...uniqueNames).all();
        (rows.results || []).forEach(function(r) {
          idMap[r.username] = r.id;
        });
      } catch (e) {
        console.warn('[move-page] 查询投票者 id 失败:', e.message);
      }
    }

    record.moveVotes = record.moveVotes.map(function(v) {
      if (typeof v === 'string' && idMap[v] != null) return idMap[v];
      return v;
    });

    function voteMatches(v, u) {
      if (typeof v === 'number') return v === u.id;
      if (typeof v === 'string') return v === u.username;
      return false;
    }

    if (record.moveVotes.some(function(v) { return voteMatches(v, user); })) {
      return json({
        error: '你已经投过票了',
        currentVotes: record.moveVotes,
        required: REQUIRED_VOTES
      }, 400);
    }

    record.moveVotes.push(user.id);
    record.moveVoteTarget = target;

    await upsertPage(env, record);

    if (record.moveVotes.length >= REQUIRED_VOTES) {
      scheduleMirror(token, env, context);
      return await performMove(token, env, context, pagePath, target, user);
    }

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
  const newPath = computeNewPath(pagePath, target);
  if (!newPath) {
    return json({ error: '无法计算目标路径（可能已在目标状态）' }, 400);
  }

  // 级联下推 —— 探测链
  let cascadeMoves;
  try {
    cascadeMoves = await findCascadeMoves(token, newPath);
  } catch (e) {
    return json({ error: '探测目标路径失败：' + e.message }, 500);
  }

  // 从最深往最浅推 —— 保证每步目标位是空的
  for (let ci = cascadeMoves.length - 1; ci >= 0; ci--) {
    const mv = cascadeMoves[ci];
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

  // 级联后目标位应为空；并发场景下可能被占 → 保守拒绝
  const targetMeta = await getFileMeta(token, newPath);

  const srcMeta = await getFileMeta(token, pagePath);
  if (!srcMeta) return json({ error: '源文件不存在' }, 404);
  const srcContent = await getFileRaw(token, pagePath);
  if (srcContent === null) return json({ error: '源文件读取失败' }, 404);

  let fileAlreadyAtTarget = false;
  if (targetMeta) {
    let targetContent;
    try {
      targetContent = await getFileRaw(token, newPath);
    } catch (e) {
      // 网络抖动更接近 500 而不是 409
      return json({ error: '目标文件读取失败，请重试' }, 500);
    }

    if (targetContent === null) {
      // 文件在 getFileMeta 和 getFileRaw 之间被删了 → 视为目标不存在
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

  rec.path = '/' + newPath;

  if (!Array.isArray(rec.tags)) rec.tags = [];
  rec.tags = rec.tags.filter(function(t) {
    return t !== '保留页' && t !== '旧页面';
  });
  if (target === 'trimmed') rec.tags.push('保留页');
  else rec.tags.push('旧页面');

  rec.lastMovedAt = Date.now();
  rec.moveVotes = [];
  rec.moveVoteTarget = null;
  rec.allowMoveByAdmin = false;

  // 用两条 UPDATE：第一条原子改 path，第二条更新其他字段
  // （不能用 upsertPage —— 它会 INSERT OR REPLACE 留下旧行）
  const oldFull = '/' + pagePath;
  const newFull = '/' + newPath;

  await env.DB.batch([
    env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?')
      .bind(newFull, oldFull),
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
    env.DB.prepare('UPDATE forum_comments SET path = ? WHERE path = ?')
      .bind(newFull, oldFull),
    env.DB.prepare('UPDATE page_ratings SET path = ? WHERE path = ?')
      .bind(newFull, oldFull)
  ]);

  // 3) 删旧文件
  //   已知局限：这步失败会留下孤儿 HTML（内容和目标相同），不影响功能
  try {
    await deleteFile(token, pagePath, 'Move: remove ' + pagePath, srcMeta.sha);
  } catch (e) {
    console.warn('[move-page] 旧文件删除失败:', pagePath, e.message);
  }

  // 4) 同步 list-names.json
  let namesSynced = true;
  let namesSyncError = null;
  try {
    await safeUpdate(
      token,
      'list-names.json',
      function(arr) {
        if (!Array.isArray(arr)) return arr;
        const oldKey = '/' + pagePath;
        const newKey = '/' + newPath;
        let changed = false;
        for (let i = 0; i < arr.length; i++) {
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
      (async function() {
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