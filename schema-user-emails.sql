-- 多邮箱支持
--
-- 背景：原本 users.email 只能存一个邮箱。改为独立的 user_emails 表后，
-- 一个账号可以绑定多个邮箱，每个邮箱都能用于「邮箱验证码登录」。
--
-- 兼容策略：代码会优先读 user_emails，表不存在时回退到 users.email。
-- 因此本脚本可以在任何时候执行，不会打断现有登录。
--
-- 执行方式（任选其一）：
--   npx wrangler d1 execute facesworld --remote --file=schema-user-emails.sql
--   或在 Cloudflare 面板 → D1 → facesworld → Console 里粘贴下面的语句
--
-- 注意：把 users.email 里已有数据迁移过来（最后一条 INSERT）只需执行一次。

CREATE TABLE IF NOT EXISTS user_emails (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  email      TEXT    NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0
);

-- 同一个邮箱不能被两个账号绑定
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_emails_email ON user_emails(email);

-- 按用户查列表
CREATE INDEX IF NOT EXISTS idx_user_emails_user ON user_emails(user_id);

-- 把 users.email 里已有的邮箱迁移过来。
-- 用 INSERT OR IGNORE 保证重复执行安全。
INSERT OR IGNORE INTO user_emails (user_id, email, is_primary, created_at)
SELECT id, LOWER(TRIM(email)), 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM users
WHERE email IS NOT NULL AND TRIM(email) <> '';
