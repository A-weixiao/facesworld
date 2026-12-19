// GET /api/sites —— 站点清单
// 权限：公开
// Cache: 3600 秒
//
// 返回 [{ prefix, displayName }]，按站点配置顺序（主站在前）。
// 统一搜索页的下拉框只消费这个接口，不在前端硬编码站点清单。
//
// 数据源是 functions/_lib/sites.js，与中间件的 SUB_SITES 是同一份。

import { cachedJson } from '../_lib/cache.js';
import { listSites } from '../_lib/sites.js';

const CACHE_TTL = 3600;

export async function onRequestGet(context) {
  return cachedJson(context, '/api/sites', CACHE_TTL, async () => {
    return { sites: listSites() };
  });
}
