// 站点清单（单一来源）
//
// 服务端中间件与 /api/sites 都从这里读，前端下拉框只消费 /api/sites 的返回。
// 之前 SUB_SITES 写死在 functions/_middleware.js 里且不导出，前端另有一份
// window.fwSites，两处新增站点时要改两遍、漏一处就漂移。
//
// 字段：
//   dirs        子站拥有的目录（主站没有，它是根路径）
//   displayName 显示名。搜索页的下拉框直接用它，所以写成完整选项文案。
//
// 主站没有域名前缀（它是 host === baseDomain 的特判），不能并进 SUB_SITES ——
// SUB_SITES 的 key 是域名前缀，main 没有这个前缀。

export const MAIN_SITE = { prefix: 'main', displayName: '主站页面' };

export const SUB_SITES = {
  sandbox: { dirs: ['sandbox', 'drafts'], displayName: '沙盒站页面' },
  download: { dirs: ['download'], displayName: '资源站页面' },
  admin: { dirs: ['admin'], displayName: '职员站页面' },
  other: { dirs: ['other'], displayName: '其他站页面' },
};

/** 按站点配置顺序返回全部站点（主站在前）。 */
export function listSites() {
  const out = [{ prefix: MAIN_SITE.prefix, displayName: MAIN_SITE.displayName }];
  for (const prefix of Object.keys(SUB_SITES)) {
    out.push({ prefix, displayName: SUB_SITES[prefix].displayName });
  }
  return out;
}
