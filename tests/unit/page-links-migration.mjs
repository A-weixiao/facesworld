// page_links 迁移的回归测试
//
// 背景：page_links 是 /api/search/backlinks 的数据源（source → target 出链表）。
// 它由 api/page-content.js 在保存页面时全量重写，但**路径本身变化**时
// （改名 / 移动 / 删除 / 归档降级）原先没有任何入口维护它 —— 于是反链
// 面板会在改名或删除后显示一条指向死路径的条目。
//
// 本测试用假 D1 记录实际执行的 SQL，断言四个入口都动了 page_links。
//
// 跑法：node tests/page-links-migration.mjs

import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log((cond ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

// ============================================================
// 可以记录 SQL 的假 D1
// ============================================================

function makeDB() {
  const log = [];

  function prep(sql) {
    const stmt = {
      sql,
      args: [],
      bind(...a) {
        this.args = a;
        return this;
      },
      async first() {
        log.push({ sql, args: this.args });
        if (/SELECT s\.token/.test(sql)) return null;
        return null;
      },
      async all() {
        log.push({ sql, args: this.args });
        return { results: [] };
      },
      async run() {
        log.push({ sql, args: this.args });
        return { meta: { changes: 1, last_row_id: 1 } };
      },
    };
    return stmt;
  }

  return {
    log,
    prepare: prep,
    async batch(stmts) {
      for (const s of stmts) log.push({ sql: s.sql, args: s.args, batch: true });
      return stmts.map(() => ({ changes: 1 }));
    },
  };
}

/** 从记录的 SQL 里筛出所有涉及 page_links 的语句。 */
function linksStatements(db) {
  return db.log.filter((x) => /page_links/.test(x.sql));
}

function describe(stmts) {
  return stmts
    .map((s) => {
      const kind = /DELETE/.test(s.sql)
        ? 'DELETE'
        : /UPDATE page_links SET source/.test(s.sql)
          ? 'UPDATE source'
          : /UPDATE page_links SET target/.test(s.sql)
            ? 'UPDATE target'
            : 'other';
      return kind + '(' + JSON.stringify(s.args) + ')';
    })
    .join(' ');
}

// ============================================================
// 1. _lib 里的三个工具函数
// ============================================================

{
  const mod = await import('file:///' + path.join(ROOT, 'functions/_lib/backlinks.js').replace(/\\/g, '/'));

  check('导出了 renamePageLinks', typeof mod.renamePageLinks === 'function');
  check('导出了 removePageLinks', typeof mod.removePageLinks === 'function');

  // renamePageLinks：两侧都要改
  {
    const db = makeDB();
    await mod.renamePageLinks({ DB: db }, 'a.html', 'b.html');
    const stmts = linksStatements(db);

    check(
      'renamePageLinks 同时更新 source 与 target',
      stmts.some((s) => /SET source/.test(s.sql)) && stmts.some((s) => /SET target/.test(s.sql)),
      describe(stmts),
    );
    check(
      'renamePageLinks 参数带前导斜杠',
      stmts.every((s) => s.args.every((a) => String(a).startsWith('/'))),
      describe(stmts),
    );
  }

  // removePageLinks：两侧都要清
  {
    const db = makeDB();
    await mod.removePageLinks({ DB: db }, 'gone.html');
    const stmts = linksStatements(db);

    check(
      'removePageLinks 同时删除 source 与 target',
      stmts.filter((s) => /DELETE/.test(s.sql)).length === 2,
      describe(stmts),
    );
  }
}

// ============================================================
// 2. _lib/page-rename.js 的级联下推
// ============================================================

{
  const mod = await import('file:///' + path.join(ROOT, 'functions/_lib/page-rename.js').replace(/\\/g, '/'));

  const db = makeDB();
  await mod.renamePageInD1({ DB: db }, 'trimmed-x.html', 'old-x.html');
  const stmts = linksStatements(db);

  check(
    '级联下推 renamePageInD1 维护 page_links',
    stmts.length === 2 &&
      stmts.some((s) => /SET source/.test(s.sql)) &&
      stmts.some((s) => /SET target/.test(s.sql)),
    describe(stmts),
  );
  check(
    '级联下推把路径改到新名字',
    stmts.every((s) => s.args[0] === '/old-x.html' && s.args[1] === '/trimmed-x.html'),
    describe(stmts),
  );
}

// ============================================================
// 3. 三个入口的源码断言
// ============================================================
//
// 这三个端点的 handler 要跑通需要大量外部依赖（GitHub、D1 表结构），
// 用假 DB 直接调用会把测试写成"模拟整个 GitHub"。
// 这里退一步：断言源码里确实在 batch 中带了 page_links 的语句。
// 配合上面已经验证过的工具函数，链路就完整了。

{
  const cases = [
    ['api/page/rename.js', '改名'],
    ['api/page/move.js', '移动'],
    ['api/page/delete.js', '删除'],
  ];

  const fs = await import('node:fs');

  // 改名与移动现在都从 _lib/page-rename.js 的 pathRenameStatements() 取语句，
  // 所以 "UPDATE page_links SET source/target" 这两个字面量不在端点文件里了。
  //
  // 这里改成两层判断：
  //   1. 端点要么自己写了 page_links，要么调用了共享构造器
  //   2. 若是后者，去共享构造器里验证两侧都在、且与其它表同批
  //
  // 直接 grep 端点文件会误判成"没管 page_links"，而上一版正是这么写的 ——
  // 于是我把语句搬走之后这四条断言全红，反而说明它们确实在检查字面量，
  // 没在检查行为。
  const libSrc = fs.readFileSync(path.join(ROOT, 'functions/_lib/page-rename.js'), 'utf8');

  for (const [rel, label] of cases) {
    const full = path.join(ROOT, 'functions', rel);
    const src = fs.readFileSync(full, 'utf8');

    const usesShared = /pathRenameStatements\s*\(/.test(src);
    const touchesLinks = /page_links/.test(src) || usesShared;
    check(`${label}端点维护 page_links`, touchesLinks, rel + (usesShared ? '（经共享构造器）' : ''));

    if (label === '删除') {
      // 删除要清两侧
      const both =
        /DELETE FROM page_links WHERE source/.test(src) &&
        /DELETE FROM page_links WHERE target/.test(src);
      check('删除端点两侧都清', both, rel);
    } else if (usesShared) {
      // 改名 / 移动：两侧都由共享构造器负责，去那里验
      const both =
        /UPDATE page_links SET source/.test(libSrc) && /UPDATE page_links SET target/.test(libSrc);
      check(`${label}端点两侧都改（经共享构造器）`, both, '_lib/page-rename.js');
    } else {
      const both =
        /UPDATE page_links SET source/.test(src) && /UPDATE page_links SET target/.test(src);
      check(`${label}端点两侧都改`, both, rel);
    }

    // 关键：必须和 pages 表在同一个 batch 里，否则会出现
    // "pages 改了、page_links 没改" 的不一致窗口
    const inBatch = usesShared
      ? // 共享构造器返回语句数组，端点把它整个交给 batch
        /env\.DB\.batch\((stmts|updates)\)/.test(src) ||
        /await env\.DB\.batch\(pathRenameStatements/.test(src)
      : /env\.DB\.batch\(\[[\s\S]{0,2000}page_links[\s\S]{0,500}\]\)/.test(src) ||
        /await env\.DB\.batch\(updates\)/.test(src);
    check(`${label}端点的 page_links 写入与其它表同批`, inBatch, rel);
  }
}

// ============================================================
// 4. 完整性：不该有入口漏掉
// ============================================================

{
  const fs = await import('node:fs');
  const apiDir = path.join(ROOT, 'functions', 'api');
  const libDir = path.join(ROOT, 'functions', '_lib');

  // 会改变页面路径的地方
  const pathMutators = [
    ['api/page/rename.js', '改名'],
    ['api/page/move.js', '移动'],
    ['api/page/delete.js', '删除'],
    ['_lib/page-rename.js', '级联下推'],
  ];

  for (const [rel, label] of pathMutators) {
    const src = fs.readFileSync(path.join(ROOT, 'functions', rel), 'utf8');
    // 端点可以直接写 page_links，也可以经共享构造器（改名/移动现在走后者）
    const touches =
      (src.match(/page_links/g) || []).length > 0 || /pathRenameStatements\s*\(/.test(src);
    check(`${label}：page_links 引用不为零`, touches, rel);
  }

  void apiDir;
  void libDir;
}

console.log('\n' + (failures === 0 ? '全部通过' : '失败 ' + failures + ' 项'));
process.exitCode = failures === 0 ? 0 : 1;
