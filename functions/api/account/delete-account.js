// POST /api/account/delete-account  { password }
// 权限：登录用户
// 限流：按用户，每小时 5 次
//
// 注销流程：删除 users 表记录与 sessions 记录，用户名立即释放。
//
// pages / drafts 索引记录不删除，保留 authorId 与 author 快照。前端通过
// /api/meta/roles 的 activeUserIds 判断用户已注销，渲染为 de-registered。
// 注销后用户名可被新用户重新注册；旧页面的作者不会指向新用户
// （id 不同）。

import { requireLogin, hashPassword, makeClearCookie } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, getFileMeta, deleteFile } from '../../_lib/github.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const rl = await checkRateLimit(env, 'delacct:' + user.id, 60 * 60 * 1000, 5, context);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const password = body.password || '';
  if (!password) return json({ error: '请输入密码' }, 400);

  const row = await env.DB.prepare(
    'SELECT password_hash, password_salt, avatar_url, is_owner, ban_until FROM users WHERE id = ?',
  )
    .bind(user.id)
    .first();
  if (!row) return json({ error: '用户不存在' }, 404);

  // 封禁期间不允许注销
  const banUntil = Number(row.ban_until) || 0;
  if (banUntil > Date.now()) {
    return json(
      {
        error: '账号处于封禁期，暂时无法注销。请等待封禁解除后再试。',
      },
      403,
    );
  }

  // 现任站长不允许直接注销
  if (row.is_owner) {
    return json(
      {
        error:
          '现任站长不能注销账号。请先到任一用户页面使用「接替站长身份」，把站长身份交给他人后再注销。',
      },
      400,
    );
  }

  // 兜底：is_owner 被异常置 0 时，若站点已无任何站长则拒绝
  const ownerCount = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM users WHERE is_owner = 1',
  ).first();
  if (!ownerCount || ownerCount.c === 0) {
    return json(
      {
        error: '当前站点没有其他站长，无法注销此账号。请先任命一位站长。',
      },
      400,
    );
  }

  const hash = await hashPassword(password, row.password_salt);
  if (hash !== row.password_hash) {
    return json({ error: '密码错误' }, 401);
  }

  const avatarUrl = row.avatar_url || null;
  const userId = user.id;

  // 注销时一并清掉所有"以该用户为主体"的附属行。
  //
  // 原先只删 sessions + users，user_emails 原样残留 —— 而 user_emails.email
  // 有 UNIQUE 约束，于是该邮箱被永久烧掉：
  //   · 想重新注册 → send-email-code 命中残留行 → 409「该邮箱已被注册」
  //   · 想绑到新账号 → bind-email → 409「该邮箱已被其他账号绑定」
  // 站点又不允许未绑邮箱的用户发言，等于本人彻底无法回归，且没有自助路径。
  //
  // 所以 user_emails 必须与 users 在同一个 batch 里删：batch 在 D1 中是
  // 事务性的，失败整体回滚，不会出现"邮箱清了但账号还在"（或反之）的半删
  // 状态。
  try {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
      env.DB.prepare('DELETE FROM user_emails WHERE user_id = ?').bind(userId),
      env.DB.prepare('DELETE FROM oauth_accounts WHERE user_id = ?').bind(userId),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId),
    ]);
  } catch (e) {
    return json({ error: '注销失败：' + safeErrorText(e) }, 500);
  }

  // 其余附属数据是"清理更好、留着也无害"的一类：它们只按 user_id 索引，
  // 不会像邮箱那样产生唯一性冲突把用户锁在门外。
  //
  // 单独执行且逐条容错，理由老环境可能缺表（upload_log / punishment_votes
  // 都是后期新增）。把这些和 users 的删除塞进同一个 batch 会让"某张表不
  // 存在"直接导致账号注销失败 —— 那比留下几行孤儿数据严重得多。
  //
  // 不删的：pages / drafts / forum_comments 保留 authorId 与 author 快照
  // （见文件头说明），帖子内容属于社区，不随账号消失。
  const OPTIONAL_CLEANUP = [
    'DELETE FROM user_follows WHERE follower_id = ? OR followee_id = ?',
    'DELETE FROM user_messages WHERE user_id = ?',
    'DELETE FROM page_ratings WHERE user_id = ?',
    'DELETE FROM forum_likes WHERE user_id = ?',
    'DELETE FROM upload_log WHERE user_id = ?',
    'DELETE FROM punishment_votes WHERE voter_id = ?',
  ];
  for (const sql of OPTIONAL_CLEANUP) {
    try {
      // 前一条 SQL 有两个占位符，其余一个。绑定数量必须与占位符一致。
      const stmt = env.DB.prepare(sql);
      await (sql.split('?').length - 1 === 2 ? stmt.bind(userId, userId) : stmt.bind(userId)).run();
    } catch (e) {
      console.warn('[delete-account] 清理附属数据失败:', sql, e && e.message);
    }
  }

  // 删除头像文件，失败不影响注销流程
  if (avatarUrl) {
    try {
      // 仅接受 avatars/user-{id}.{ext} 格式，拒绝任何包含 .. 的路径
      const clean = avatarUrl.replace(/^\//, '').split('?')[0];
      const expectedPrefix = 'avatars/user-' + user.id + '.';
      if (
        clean.indexOf(expectedPrefix) === 0 &&
        /^avatars\/user-\d+\.(png|jpe?g|gif|webp)$/i.test(clean)
      ) {
        const token = await getInstallationToken(env);
        const meta = await getFileMeta(token, clean);
        if (meta) {
          await deleteFile(token, clean, 'Delete avatar for ' + user.username, meta.sha);
        }
      }
    } catch (e) {
      // 不阻塞注销
    }
  }

  return json({ success: true }, 200, { 'Set-Cookie': makeClearCookie('sid', env) });
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
