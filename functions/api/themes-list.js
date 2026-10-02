// GET /api/themes-list
// 返回所有板式（pages 表里 tags 含 "板式" 的记录）
// 元数据从 CSS 注释头解析。Cache 60 秒。

import { json } from '../_lib/auth.js';
import { listPages } from '../_lib/pages.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';

const CACHE_TTL = 60;

function parseThemeMeta(cssContent) {
  const meta = { image: '', category: '', desc: '', title: '', subtitle: '' };
  const re = /@theme-(image|category|desc|title|subtitle):\s*([^\n]*)/g;
  let m;
  while ((m = re.exec(cssContent)) !== null) {
    meta[m[1]] = m[2].trim();
  }
  return meta;
}

// 内置板式：这些板式没有独立的 CSS 注释头（复用 common.css / moonlight.css）
// 元数据硬编码在这里，作为读不到 CSS 注释头时的回退
const BUILTIN_THEMES = {
  'faces-world': {
    displayTitle: "Face's World板式",
    category: '默认板式',
    desc: '站点的默认主题，支持深色/浅色模式切换，适用于所有页面。采用等宽字体与极简边框设计。',
    image: "Face's World板式.jpg",
    subtitle: '与脸共度余生'
  },
  'moonlight': {
    displayTitle: '海上生明月',
    category: '月之明系列板式',
    desc: '月色真美',
    image: '月之明-海上生明月板式.jpg',
    subtitle: '海上生明月'
  }
};

export async function onRequestGet(context) {
  const { request, env } = context;

  const cache = caches.default;
  const cacheKey = new Request(
    new URL('/api/themes-list', request.url).toString(),
    { method: 'GET' }
  );

  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return new Response(await cached.text(), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=' + CACHE_TTL,
          'X-Cache': 'HIT'
        }
      });
    }
  } catch (e) {
    console.warn('[themes-list] cache.match 失败:', e.message);
  }

  try {
    const pages = await listPages(env);
    const themePages = pages.filter(function(p) {
      return Array.isArray(p.tags) && p.tags.indexOf('板式') !== -1;
    });

    const token = await getInstallationToken(env);

    const themes = [];
    for (let i = 0; i < themePages.length; i++) {
      const p = themePages[i];
      const path = String(p.path || '').replace(/^\//, '');
      const m = path.match(/^theme-([a-z0-9-]+)\.html?$/);
      if (!m) continue;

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
        date: p.date || ''
      };

      // 先查 CSS 注释头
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
      } catch (e) {
        // 单个主题元数据读取失败不影响整体
      }

      // 读不到 CSS 注释头 → 用内置回退
      if (!fromCss && BUILTIN_THEMES[themeId]) {
        Object.assign(theme, BUILTIN_THEMES[themeId]);
      }

      themes.push(theme);
    }

    const response = new Response(JSON.stringify({ themes: themes }), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=' + CACHE_TTL,
        'X-Cache': 'MISS'
      }
    });

    try {
      context.waitUntil(cache.put(cacheKey, response.clone()));
    } catch (e) {
      console.warn('[themes-list] cache.put 失败:', e.message);
    }

    return response;
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}