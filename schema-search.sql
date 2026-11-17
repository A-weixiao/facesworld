-- 全文搜索索引
--
-- 背景：正文文件存放在 GitHub 仓库，不在 D1 里，所以搜索无法直接
-- 拿到内容。必须单独维护一份可检索的副本，在页面保存时同步。
--
-- 本脚本提供两套结构，代码按可用性自动选择：
--   A. pages_fts  —— FTS5 虚拟表，trigram 分词，对中文友好
--   B. body_text  —— pages 表的普通列，LIKE 回退
--
-- 若 D1 不支持 FTS5，只执行 B 部分即可——搜索仍能搜到正文，只是较慢。
--
-- 执行方式：
--   npx wrangler d1 execute facesworld --remote --file=schema-search.sql
--   或在 Cloudflare 面板 → D1 → facesworld → Console 粘贴
--
-- 注意：ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，重复执行会报
-- "duplicate column name"。若报此错，说明该列已存在，忽略即可。

-- ============================================================
-- A. FTS5 虚拟表
-- ============================================================
--
-- tokenize='trigram' 每三个字符切一个词元，中文子串匹配效果好：
--   正文含 "书架会自行重组"，搜 "书架" 能命中（词元 "书架会" 含它）。
-- 代价是索引体积大于普通分词，本站规模下不成问题。
CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
  path UNINDEXED,
  title,
  body,
  tokenize = 'trigram'
);

-- ============================================================
-- B. 纯文本列（回退方案）
-- ============================================================
--
-- 存去掉标签后的正文，写入时截断到 20000 字符。
ALTER TABLE pages ADD COLUMN body_text TEXT;

-- 按日期排序（列表页与最近更新都用到）
CREATE INDEX IF NOT EXISTS idx_pages_date ON pages(date DESC);

-- ============================================================
-- C. 首次回填
-- ============================================================
--
-- 建表后历史页面还没有索引数据，访问 /api/search-rebuild 触发回填。
-- 该端点需要站长登录，会逐页读取 GitHub 上的内容并写索引。
