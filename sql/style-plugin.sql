-- 为「样式插件选择」功能加字段。
--
-- 在 Cloudflare D1 上执行：
--   wrangler d1 execute <数据库名> --remote --file=sql/style-plugin.sql
--
-- 只加字段、不改动已有数据。style_plugin_id 存 downloads.id，
-- 空串表示"不使用任何样式插件"（恢复站点默认样式）。
--
-- 代码对缺列是容错的：
--   · bootstrap.js 查不到该列会退回不含它的查询（不会丢登录态）
--   · update-preferences.js 会在报错信息里带上这句 ALTER 提示
-- 所以这个迁移可以晚一点做，不会让站点挂掉 —— 只是样式选择存不下来。

ALTER TABLE users ADD COLUMN style_plugin_id TEXT DEFAULT '';
