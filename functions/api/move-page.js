// ==============================================================
// functions/api/move-page.js
// POST /api/move-page   body: { path, target: 'trimmed' | 'old' }
// 管理员投票制：满 2 票执行；站长直接执行
// 站长的页面需 allowMoveByAdmin = true 才允许管理员操作
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile, safeUpdate
} from '../_lib/github.js';

const PAGES_FILE = 'pages.json';
const REQUIRED_VOTES = 2;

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

  // 去掉所有已知前缀
  base = base.replace(/^(old-|trimmed-)+/, '');

  return dir + wantedPrefix + base + ext;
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

    const pagesRaw = await getFileRaw(token, PAGES_FILE);
    if (!pagesRaw) return json({ error: 'pages.json 不存在' }, 500);
    let pages;
    try { pages = JSON.parse(pagesRaw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 格式错误' }, 500);

    var idx = -1;
    for (var i = 0; i < pages.length; i++) {
      if (String(pages[i].path || '').replace(/^\//, '') === pagePath) {
        idx = i; break;
      }
    }
    if (idx === -1) return json({ error: '找不到该页面记录' }, 404);

    var record = pages[idx];

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }

    //  移动冷却：24 小时内只能移动 1 次（站长例外）
    var MOVE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
    var lastMoved = Number(record.lastMovedAt) || 0;
    var isOwnerCaller = !!user.is_owner;

    if (!isOwnerCaller && lastMoved > 0) {
      var elapsed = Date.now() - lastMoved;
      if (elapsed < MOVE_COOLDOWN_MS) {
        var remainingMs = MOVE_COOLDOWN_MS - elapsed;
        var remainingMin = Math.ceil(remainingMs / 60000);
        var remainingStr = remainingMin < 60
          ? remainingMin + ' 分钟'
          : Math.ceil(remainingMin / 60) + ' 小时';

        return json({
          error: '该页面最近已被移动过，请在 ' + remainingStr + ' 后再试。'
        }, 429);
      }
    }

    //  判断是否页面作者
    var isAuthor = record.authorId != null && record.authorId === user.id;

    //  作者本人：直接执行，不需要投票
    if (isAuthor) {
      return await performMove(token, pagePath, target, user, context);
    }

    // 以下都是"非作者"的情况

    // 检查是否站长的页面
    if (record.authorId != null) {
      var targetUser = await env.DB.prepare(
        'SELECT is_owner FROM users WHERE id = ?'
      ).bind(record.authorId).first();

      if (targetUser && targetUser.is_owner) {
        // 站长的页面，管理员需要先获得授权
        if (!record.allowMoveByAdmin) {
          return json({
            error: '这是站长的页面，在站长同意之前你没有权限更改。'
          }, 403);
        }
      }
    }

    // 站长（非作者）：直接执行
    if (isOwner) {
      return await performMove(token, pagePath, target, user, context);
    }

    // 管理员（非作者）：投票
    if (!isAdmin) {
      return json({ error: '只有页面作者、管理员或站长可以操作' }, 403);
    }

    if (!Array.isArray(record.moveVotes)) record.moveVotes = [];

    // 如果之前的投票目标不同，重置投票
    if (record.moveVotes.length > 0 && record.moveVoteTarget !== target) {
      record.moveVotes = [];
    }
    record.moveVoteTarget = target;

    // ============================================================
    //  一次性归一化所有字符串票 → id
    //
    //  在写盘之前，把当前记录里所有字符串票（老格式）一次性查 DB
    //  转成数字 id。这样磁盘上 moveVotes 从此只有 id。
    //
    //  查不到的字符串（用户已注销）保留原样——它是历史票，不能丢。
    // ============================================================
    var stringVotes = record.moveVotes.filter(function (v) {
      return typeof v === 'string' && v;
    });

    var idMap = {};
    if (stringVotes.length > 0) {
      // 去重，减少 IN 子句长度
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
        // 查不到就不转——宁可保留字符串，也不要丢票
      }
    }

    // 把 record.moveVotes 先原地归一化（内存快照）
    record.moveVotes = record.moveVotes.map(function (v) {
      if (typeof v === 'string' && idMap[v] != null) return idMap[v];
      return v;
    });

    // 判重：当前用户是否已投
    function voteMatches(v, u) {
      if (typeof v === 'number') return v === u.id;
      if (typeof v === 'string') return v === u.username;   // 兜底
      return false;
    }

    if (record.moveVotes.some(function (v) { return voteMatches(v, user); })) {
      return json({
        error: '你已经投过票了',
        currentVotes: record.moveVotes,
        required: REQUIRED_VOTES
      }, 400);
    }

    //  从 safeUpdate 内回传真实票数
    var finalVotes = null;
    var reachedThreshold = false;

    await safeUpdate(
      token,
      PAGES_FILE,
      function(pages) {
        var rec = null;
        for (var i = 0; i < pages.length; i++) {
          if (String(pages[i].path || '').replace(/^\//, '') === pagePath) {
            rec = pages[i];
            break;
          }
        }
        if (!rec) throw new Error('页面记录消失');
        if (!Array.isArray(rec.moveVotes)) rec.moveVotes = [];

        // 目标变了就重置
        if (rec.moveVotes.length > 0 && rec.moveVoteTarget !== target) {
          rec.moveVotes = [];
        }
        rec.moveVoteTarget = target;

        //  用之前查到的 idMap 一次转完所有字符串票
        rec.moveVotes = rec.moveVotes.map(function (v) {
          if (typeof v === 'string' && idMap[v] != null) return idMap[v];
          return v;
        });

        //  用 id 判重
        if (rec.moveVotes.indexOf(user.id) === -1) {
          rec.moveVotes.push(user.id);
        }

        finalVotes = rec.moveVotes.slice();
        reachedThreshold = finalVotes.length >= REQUIRED_VOTES;
        return formatJsonArray(pages);
      },
      'Vote move: ' + pagePath
    );

    // 票数够了 → 立即执行移动
    if (reachedThreshold) {
      return await performMove(token, pagePath, target, user, context);
    }

    return json({
      success: false,
      voted: true,
      currentVotes: finalVotes,
      required: REQUIRED_VOTES,
      message: '已记录你的同意，还需 ' + (REQUIRED_VOTES - finalVotes.length) + ' 位管理员同意'
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

async function performMove(token, pagePath, target, user, context) {
  var newPath = computeNewPath(pagePath, target);
  if (!newPath) {
    return json({ error: '无法计算目标路径（可能已在目标状态）' }, 400);
  }

  const targetMeta = await getFileMeta(token, newPath);
  if (targetMeta) {
    return json({ error: '目标文件 ' + newPath + ' 已存在' }, 409);
  }

  const srcMeta = await getFileMeta(token, pagePath);
  if (!srcMeta) return json({ error: '源文件不存在' }, 404);
  const srcContent = await getFileRaw(token, pagePath);
  if (srcContent === null) return json({ error: '源文件读取失败' }, 404);

  //  顺序：写新文件 → 改索引 → 删旧文件
  //   这样任何一步失败，用户都不会落到"索引指向不存在的文件"的状态。

  // 1) 写新文件（并发下可能已被他人抢建 → 明确返回 409）
  try {
    await putFile(
      token,
      newPath,
      srcContent,
      'Move: ' + pagePath + ' → ' + newPath + ' (by ' + user.username + ')'
    );
  } catch (e) {
    if (e && e.name === 'ConflictError') {
      return json({ error: '目标文件已被他人创建：' + newPath }, 409);
    }
    throw e;
  }

  // 2) 改索引（safeUpdate 内部已带重试；若三次都失败，抛异常 → 前端收到 500，
  //    此时新文件已存在但索引未变，用户仍可访问旧路径，不会 404）
  try {
    await safeUpdate(
      token,
      PAGES_FILE,
      function(pagesList) {
        var rec = null;
        for (var i = 0; i < pagesList.length; i++) {
          if (String(pagesList[i].path || '').replace(/^\//, '') === pagePath) {
            rec = pagesList[i];
            break;
          }
        }
        if (!rec) throw new Error('页面记录消失');
        rec.path = '/' + newPath;
        if (!Array.isArray(rec.tags)) rec.tags = [];
        rec.tags = rec.tags.filter(function(t) {
          return t !== '保留页' && t !== '旧页面';
        });
        if (target === 'trimmed') {
          rec.tags.push('保留页');
        } else {
          rec.tags.push('旧页面');
        }
        rec.lastMovedAt = Date.now();
        delete rec.moveVotes;
        delete rec.moveVoteTarget;
        delete rec.allowMoveByAdmin;
        return formatJsonArray(pagesList);
      },
      'Move entry: ' + pagePath + ' → ' + newPath
    );
  } catch (e) {
    // 索引更新失败：新文件已写成功，但索引没变。
    // 此时宁可留一个"幽灵新文件"，也不要留"悬空旧链接"。
    return json({
      error: '索引更新失败：' + e.message + '（新文件 ' + newPath + ' 已写入，可手动重试）'
    }, 500);
  }

  // 3) 删旧文件（失败也不致命，用户已经能访问新路径）
  try {
    await deleteFile(token, pagePath, 'Move: remove ' + pagePath, srcMeta.sha);
  } catch (e) {
    // 旧文件删除失败：不影响可用性，最多是站里多一个幽灵文件
    // 记录一下，但不影响成功返回
    console.warn('[move-page] 旧文件删除失败:', pagePath, e.message);
  }

  //  同步 list-names.json 里的路径（如果有）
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

  //  异步重算反链（路径变了，target 集合也变了）
  if (context && typeof context.waitUntil === 'function') {
    context.waitUntil(
      (async function () {
        try {
          const { rebuildBacklinks } = await import('../_lib/backlinks.js');
          await rebuildBacklinks(token);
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