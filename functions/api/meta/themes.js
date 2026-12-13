// GET /api/meta/themes —— 返回所有已上线的板式
// 权限：公开
// Cache: 60 秒
//
// 板式页面以 pages 表中 tags 包含"板式"的记录为准。元数据依次从
// css/<themeId>.css 的注释头解析。若 CSS 注释头缺失元数据，则回退
// 至 BUILTIN_THEMES 中的硬编码条目。

import { listPages } from '../../_lib/pages.js';
import { getInstallationToken, getFileRaw } from '../../_lib/github.js';
import { cachedJson } from '../../_lib/cache.js';

const CACHE_TTL = 60;

// 从 CSS 注释头解析 @theme-* 元数据
function parseThemeMeta(cssContent) {
  const meta = { image: '', category: '', desc: '', title: '', subtitle: '' };
  const re = /@theme-(image|category|desc|title|subtitle):\s*([^\n]*)/g;
  let m;
  while ((m = re.exec(cssContent)) !== null) {
    meta[m[1]] = m[2].trim();
  }
  return meta;
}

// 内置板式的回退元数据。用于尚无 CSS 注释头或注释头不完整的板式。
// 一旦对应 CSS 文件补齐注释头，此处的条目即不再生效。
const BUILTIN_THEMES = {
  'faces-world': {
    displayTitle: "Face's World板式",
    category: '默认板式',
    desc: '站点的默认主题，支持深色/浅色模式切换，适用于所有页面。采用等宽字体与极简边框设计。',
    image: 'Face_s_World板式.jpg',
    subtitle: '与脸共度余生',
  },
  moonlight: {
    displayTitle: '海上生明月',
    category: '月之明系列板式',
    desc: '月色真美',
    image: '月之明-海上生明月板式.jpg',
    subtitle: '海上生明月',
  },
};

export async function onRequestGet(context) {
  const { env } = context;

  return cachedJson(context, '/api/meta/themes', CACHE_TTL, async () => {
    const pages = await listPages(env);
    const themePages = pages.filter((p) => Array.isArray(p.tags) && p.tags.indexOf('板式') !== -1);
    const token = await getInstallationToken(env);
    const themes = [];

    for (let i = 0; i < themePages.length; i++) {
      const p = themePages[i];
      const path = String(p.path || '').replace(/^\//, '');
      // 板式展示页的文件名是 `theme_<id>.html`（下划线）。
      //
      // 这里原先写的是 `theme-`（连字符），而 publish-draft.js 落盘用的是
      // `theme_<id>.html` —— 两边不一致的直接后果是：**任何新发布的板式都
      // 不会出现在板式总览与沙盒站的板式下拉里**。
      //
      // 中间有一段时间用 /^theme[-_]/ 同时认两种形态过渡。现在历史文件
      // 已全部改名成下划线，兼容分支随之去掉：只认 `_`，再出现连字符
      // 命名说明有新代码走岔了，下面的 warn 会把它暴露出来。
      //
      // ID 内部允许连字符（theme_faces-world.html），因为 ID 来自 CSS
      // 文件名与 @theme-* 元数据，不在这次统一范围内。
      const m = path.match(/^theme_([a-z0-9-]+)\.html?$/);
      if (!m) {
        // 挂了"板式"标签但文件名不合规 —— 多半是命名漂移，记一笔便于排查
        console.warn('[themes] 跳过命名不符的板式页面:', path);
        continue;
      }

      const themeId = m[1];
      const theme = {
        id: themeId,
        path: '/' + path,
        displayTitle: p.title || themeId,
        subtitle: '',
        category: '',
        desc: '',
        image: '',
        author: p.author || '',
        authorId: p.authorId != null ? p.authorId : null,
        date: p.date || '',
      };

      // 优先从 CSS 注释头读取元数据
      let fromCss = false;
      try {
        const cssContent = await getFileRaw(token, 'css/' + themeId + '.css');
        if (cssContent) {
          const meta = parseThemeMeta(cssContent);
          if (meta.title) {
            theme.displayTitle = meta.title + '板式';
            fromCss = true;
          }
          if (meta.subtitle) theme.subtitle = meta.subtitle;
          if (meta.category) theme.category = meta.category;
          if (meta.desc) theme.desc = meta.desc;
          if (meta.image) theme.image = meta.image;
        }
      } catch (e) {}

      // CSS 注释头缺元数据时回退至内置条目
      if (!fromCss && BUILTIN_THEMES[themeId]) {
        Object.assign(theme, BUILTIN_THEMES[themeId]);
      }
      themes.push(theme);
    }
    return { themes };
  });
}
