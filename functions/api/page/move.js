// POST /api/page/move  { path, target: 'trimmed' | 'old' }
// 权限：页面作者本人 / 管理员 / 站长
//
// 作者本人直接执行。站长直接执行。管理员需 2 票同意。
//
// 站长的页面需 allowMoveByAdmin = true 时管理员才可操作。
//
// 移动流程含级联下推：目标文件名已被占用时，将冲突链从最深端开始
// 依次重命名，为目标位空出位置。级联中途失败时反向回滚已完成步骤；
// 回滚失败时写入 meta 表供人工排查。

import { getUserFromRequest, json } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';
import { logAction } from '../../_lib/admin-log.js';
import { syncBacklinksAfterMove } from '../../_lib/sync-backlinks.js';
import {
  getInstallationToken,
  getFileMeta,
  getFileRaw,
  putFile,
  deleteFile,
} from '../../_lib/github.js';
import {
  findCascadeMoves,
  renamePageFile,
  renamePageInD1,
  pathRenameStatements,
  ARCHIVE_PREFIX,
  RETIRED_PREFIX,
} from '../../_lib/page-rename.js';
import { getPage, upsertPage, scheduleMirror } from '../../_lib/pages.js';

const REQUIRED_VOTES = 2;
const MOVE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

// 计算目标路径。去掉现有前缀后加上目标前缀。
// 已在目标状态时返回 null。
//
// ⚠️ 前缀一律用 _lib/page-rename.js 导出的常量，不要在这里写字面量。
//
// 这里曾经手写了一套**下划线**版本（old_ / trimmed_），而 page-rename.js
// 同一时间已经统一到连字符（old- / trimmed-）。两种规范并存的后果：
//
//   移动 hub.html 到"旧页面"  → 写出 old_hub.html
//   而仓库里真实的归档是      → old-hub.html
//
// 于是：每次移动都在 git 里新建一个下划线体系的孤儿文件；级联下推
// （pushDownName / findCascadeMoves）与侧栏链接（/old-hub）都看不见它；
// 幂等判断也失效 —— old-hub.html 再移到 trimmed 会被算成
// trimmed_old-hub.html，而不是被 return null 拦下。
function computeNewPath(srcPath, target) {
  if (srcPath.indexOf('drafts/') === 0) return null;

  const slashIdx = srcPath.lastIndexOf('/');
  const dir = slashIdx >= 0 ? srcPath.slice(0, slashIdx + 1) : '';
  const name = slashIdx >= 0 ? srcPath.slice(slashIdx + 1) : srcPath;

  const m = name.match(/^(.+)\.(html?)$/i);
  if (!m) return null;
  let base = m[1];
  const ext = '.' + m[2];

  const wantedPrefix = target === 'trimmed' ? RETIRED_PREFIX : ARCHIVE_PREFIX;

  // 已经处于目标状态：不再移动
  if (base.indexOf(wantedPrefix) === 0) return null;

  // 剥掉可能叠了多层的旧前缀（old-old-x → x），再挂目标前缀。
  //
  // 同时剥**下划线**形态：仓库里可能还留着历史文件
  // （`old_hub.html`），那是统一前缀之前写的。不剥的话
  // `old_hub.html → old` 会变成 `old-old_hub.html`，一个永远没人访问的
  // 双层文件。README 的「已知限制」里记着这条例外，这里把它收敛掉。
  const prefixRe = new RegExp(
    '^(?:(?:' + ARCHIVE_PREFIX + '|' + RETIRED_PREFIX + ')|(?:old_|trimmed_))+',
  );
  base = base.replace(prefixRe, '');

  return dir + wantedPrefix + base + ext;
}

export async function onRequest(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const caller = await env.DB.prepare('SELECT is_owner, is_admin FROM users WHERE id = ?')
    .bind(user.id)
    .first();
  if (!caller) return json({ error: '用户不存在' }, 404);

  const isOwner = !!caller.is_owner;
  const isAdmin = !!caller.is_admin;

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const pagePath = (body.path || '').trim().replace(/^\//, '');
  const target = body.target;

  if (!pagePath || !/^[a-z0-9_\-]+\.html?$/.test(pagePath)) {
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

    // 移动冷却 24 小时。站长例外。
    if (!isOwner && record.lastMovedAt) {
      const elapsed = Date.now() - record.lastMovedAt;
      if (elapsed < MOVE_COOLDOWN_MS) {
        const remainingMin = Math.ceil((MOVE_COOLDOWN_MS - elapsed) / 60000);
        const remainingStr =
          remainingMin < 60 ? remainingMin + ' 分钟' : Math.ceil(remainingMin / 60) + ' 小时';
        return json(
          {
            error: '该页面最近已被移动过，请在 ' + remainingStr + ' 后再试。',
          },
          429,
        );
      }
    }

    // 作者本人直接执行
    const isAuthor = record.authorId === user.id;
    if (isAuthor) {
      return await performMove(token, env, context, pagePath, target, user);
    }

    // 站长的页面：未授权时管理员不能操作
    if (record.authorId != null) {
      const targetUser = await env.DB.prepare('SELECT is_owner FROM users WHERE id = ?')
        .bind(record.authorId)
        .first();
      if (targetUser && targetUser.is_owner && !record.allowMoveByAdmin) {
        return json(
          {
            error: '这是站长的页面，在站长同意之前你没有权限更改。',
          },
          403,
        );
      }
    }

    // 站长（非作者）直接执行
    if (isOwner) {
      return await performMove(token, env, context, pagePath, target, user);
    }

    // 管理员（非作者）投票
    if (!isAdmin) {
      return json({ error: '只有页面作者、管理员或站长可以操作' }, 403);
    }

    if (!Array.isArray(record.moveVotes)) record.moveVotes = [];

    // 目标变化时重置已有投票
    if (record.moveVotes.length > 0 && record.moveVoteTarget !== target) {
      record.moveVotes = [];
    }

    // 一次性将旧的字符串投票转换为用户 ID。
    // 早期版本使用用户名投票，迁移后统一使用 id。
    const stringVotes = record.moveVotes.filter(function (v) {
      return typeof v === 'string' && v;
    });

    const idMap = {};
    if (stringVotes.length > 0) {
      const uniqueNames = [];
      const seen = {};
      stringVotes.forEach(function (n) {
        if (!seen[n]) {
          seen[n] = 1;
          uniqueNames.push(n);
        }
      });
      const placeholders = uniqueNames
        .map(function () {
          return '?';
        })
        .join(',');
      try {
        const rows = await env.DB.prepare(
          'SELECT id, username FROM users WHERE username IN (' + placeholders + ')',
        )
          .bind(...uniqueNames)
          .all();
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

    function voteMatches(v, u) {
      if (typeof v === 'number') return v === u.id;
      if (typeof v === 'string') return v === u.username;
      return false;
    }

    if (
      record.moveVotes.some(function (v) {
        return voteMatches(v, user);
      })
    ) {
      return json(
        {
          error: '你已经投过票了',
          currentVotes: record.moveVotes,
          required: REQUIRED_VOTES,
        },
        400,
      );
    }

    record.moveVotes.push(user.id);
    record.moveVoteTarget = target;

    await upsertPage(env, record);

    await logAction(env, user, {
      action: 'page_move_vote',
      targetType: 'page',
      targetId: pagePath,
      targetName: record.title || pagePath,
      details: { target: target, voteCount: record.moveVotes.length },
    });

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
      message:
        '已记录你的同意，还需 ' + (REQUIRED_VOTES - record.moveVotes.length) + ' 位管理员同意',
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

async function performMove(token, env, context, pagePath, target, user) {
  const newPath = computeNewPath(pagePath, target);
  if (!newPath) {
    return json({ error: '无法计算目标路径（可能已在目标状态）' }, 400);
  }

  // 级联下推：探测目标路径已被占用时形成的冲突链
  let cascadeMoves;
  try {
    cascadeMoves = await findCascadeMoves(token, newPath);
  } catch (e) {
    return json({ error: '探测目标路径失败：' + safeErrorText(e) }, 500);
  }

  // 从最深端开始执行，保证每一步的目标位都为空
  const completed = [];
  for (let ci = cascadeMoves.length - 1; ci >= 0; ci--) {
    const mv = cascadeMoves[ci];
    try {
      await renamePageFile(token, mv.from, mv.to);
      await renamePageInD1(env, mv.from, mv.to);
      completed.push(mv);
    } catch (e) {
      // 反向回滚已完成的步骤。从最后完成的开始，保证每步源位空出。
      let rollbackFailed = 0;
      for (let k = completed.length - 1; k >= 0; k--) {
        const rb = completed[k];
        try {
          await renamePageFile(token, rb.to, rb.from);
          await renamePageInD1(env, rb.to, rb.from);
        } catch (e2) {
          rollbackFailed++;
          console.error('[move-page] 回滚失败:', rb.from, '→', rb.to, ':', e2.message);
        }
      }
      const rollbackMsg =
        rollbackFailed === 0
          ? '已回滚 ' + completed.length + ' 个已完成步骤。'
          : '已回滚 ' +
            (completed.length - rollbackFailed) +
            ' 个步骤，' +
            rollbackFailed +
            ' 个失败（需手动检查）。';

      // 回滚失败时 D1 与 GitHub 可能不一致，写入待处理项供人工排查。
      // 查询方式：
      //   SELECT * FROM meta WHERE key LIKE 'pending_rollback_%'
      if (rollbackFailed > 0) {
        try {
          const logKey = 'pending_rollback_' + Date.now();
          await env.DB.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
            .bind(
              logKey,
              JSON.stringify({
                at: Date.now(),
                operator: user.username,
                operatorId: user.id,
                pagePath: pagePath,
                target: target,
                failedAt: { from: mv.from, to: mv.to, error: safeErrorText(e) },
                completedMoves: completed,
                rollbackFailed: rollbackFailed,
              }),
            )
            .run();
        } catch (logErr) {
          console.error('[move-page] 记录待处理项失败:', logErr.message);
        }
      }

      return json(
        {
          // e.message 来自 github.js 的 upstreamError / ConflictError，
          // 可能带 GitHub 响应体片段（仓库名、路径、权限提示）。
          // 原始文本进日志，对外只给安全版本 —— 与同文件其它分支一致。
          error:
            '级联重命名失败（' +
            mv.from +
            ' → ' +
            mv.to +
            '）：' +
            safeErrorText(e) +
            '\n\n' +
            rollbackMsg,
          rolledBack: completed.length - rollbackFailed,
          rollbackFailed: rollbackFailed,
          cascadeTotal: cascadeMoves.length,
          needsManualFix: rollbackFailed > 0,
        },
        500,
      );
    }
  }

  // 级联完成后目标位应为空。并发场景下可能已被占用，此时保守拒绝。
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
      // 网络抖动更接近 500 而非 409
      return json({ error: '目标文件读取失败，请重试' }, 500);
    }

    if (targetContent === null) {
      // 在 getFileMeta 与 getFileRaw 之间被删除，视为目标不存在
      fileAlreadyAtTarget = false;
    } else if (targetContent === srcContent) {
      fileAlreadyAtTarget = true;
    } else {
      return json({ error: '目标文件 ' + newPath + ' 已存在且内容不同' }, 409);
    }
  }

  // 1. 写入新文件。仅在目标不存在或非残留时执行。
  if (!fileAlreadyAtTarget) {
    try {
      await putFile(
        token,
        newPath,
        srcContent,
        'Move: ' + pagePath + ' → ' + newPath + ' (by ' + user.username + ')',
      );
    } catch (e) {
      if (e && e.name === 'ConflictError') {
        return json({ error: '目标文件已被修改，请刷新重试' }, 409);
      }
      throw e;
    }
  }

  // 2. 更新 D1 记录。重新读取一次，避免使用旧快照。
  //
  // 此处有意防止 TOCTOU：中间隔着 GitHub 文件操作与级联重命名，
  // 首次读取的 record 可能已过期。
  const rec = await getPage(env, pagePath);
  if (!rec) {
    return json({ error: '页面记录消失' }, 500);
  }

  rec.path = '/' + newPath;

  if (!Array.isArray(rec.tags)) rec.tags = [];
  rec.tags = rec.tags.filter(function (t) {
    return t !== '保留页' && t !== '旧页面';
  });
  if (target === 'trimmed') rec.tags.push('保留页');
  else rec.tags.push('旧页面');

  rec.lastMovedAt = Date.now();
  rec.moveVotes = [];
  rec.moveVoteTarget = null;
  rec.allowMoveByAdmin = false;

  // 使用两条 UPDATE 而非 upsertPage。upsertPage 采用 INSERT OR REPLACE，
  // 在 path 已变更后会留下旧行。
  const newFull = '/' + newPath;

  // 所有"跟着 path 走的表"都从 pathRenameStatements() 取，不手写。
  // 这里曾手写过一份五张表的版本、漏了 pages_fts —— 移动之后该页从全文
  // 检索里永久消失（search/index.js 的 JOIN pages 匹配不上）。
  const stmts = pathRenameStatements(env, pagePath, newPath);

  stmts.push(
    env.DB.prepare(
      'UPDATE pages SET title = ?, tags = ?, co_authors = ?, ' +
        'move_votes = ?, move_vote_target = ?, allow_move_by_admin = ?, ' +
        'last_moved_at = ? WHERE path = ?',
    ).bind(
      rec.title || '',
      JSON.stringify(rec.tags || []),
      JSON.stringify(rec.coAuthors || []),
      JSON.stringify(rec.moveVotes || []),
      rec.moveVoteTarget || null,
      rec.allowMoveByAdmin ? 1 : 0,
      rec.lastMovedAt || 0,
      newFull,
    ),
  );

  await env.DB.batch(stmts);

  // 3. 删除旧文件。失败时仅留下一个内容相同的孤儿 HTML，不影响功能。
  try {
    await deleteFile(token, pagePath, 'Move: remove ' + pagePath, srcMeta.sha);
  } catch (e) {
    console.warn('[move-page] 旧文件删除失败:', pagePath, e.message);
  }

  // 4. 异步镜像 pages.json
  scheduleMirror(token, env, context);

  // 5. 异步重算反链
  if (context && typeof context.waitUntil === 'function') {
    context.waitUntil(
      (async function () {
        try {
          const { rebuildBacklinks } = await import('../../_lib/backlinks.js');
          await rebuildBacklinks(token, env);
        } catch (e) {
          console.error('[move-page] 反链重算失败:', e.message);
        }
      })(),
    );
  }

  // 6. 异步修复全站反链链接
  if (context && typeof context.waitUntil === 'function') {
    context.waitUntil(
      (async function () {
        try {
          // 等待前一步的 D1 更新稍微同步一下
          await new Promise((r) => setTimeout(r, 2000));

          // 1. 批量修复链接（1 个 commit）
          const result = await syncBacklinksAfterMove(token, env, pagePath, newPath);

          if (result.count > 0) {
            console.log(`[move-page] 已自动更新 ${result.count} 个页面的链接。`);
            // 2. 链接变了，必须重新计算反链（会产生 1 个 commit）
            const { rebuildBacklinks } = await import('../../_lib/backlinks.js');
            await rebuildBacklinks(token, env);
          }
        } catch (e) {
          console.error('[move-page] 自动更新反链失败:', e.message);
        }
      })(),
    );
  }

  await logAction(env, user, {
    action: 'page_move_execute',
    targetType: 'page',
    targetId: pagePath,
    targetName: newPath,
    details: { from: pagePath, to: newPath, target: target },
  });

  return json({
    success: true,
    from: pagePath,
    to: newPath,
    target: target,
  });
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
