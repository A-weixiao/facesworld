import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  hasStyleElementEscape,
  isAllowedAuthorScriptSource,
  sanitizeAuthorHtml,
} from '../../functions/_lib/content-safety.js';
import { injectMeta } from '../../functions/_lib/meta.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function readBootWrites() {
  const output = [];
  const script = {
    src: 'https://fswd.wwxx.uk/js/boot.js?v=20261227-4',
    getAttribute: (name) => (name === 'data-preset' ? 'page' : null),
  };
  const document = {
    currentScript: script,
    getElementsByTagName: () => [script],
    write: (value) => output.push(value),
  };
  const window = {
    fw: {
      navigation: {
        configure() {},
        beginInitialRoute() {},
        endInitialRoute() {},
      },
    },
  };

  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/boot.js'), 'utf8'), {
    window,
    document,
    console,
    JSON,
    Object,
  });
  return output;
}

test('HTML sanitation keeps document markers and trusted site scripts', () => {
  const input =
    '<!doctype html><html><head><!-- EDIT_START --><script src="/js/boot.js?v=1"></script>' +
    '<!-- EDIT_END --></head><body><p class="note">Safe content</p></body></html>';
  const output = sanitizeAuthorHtml(input);

  assert.match(output, /^<!DOCTYPE html>/);
  assert.match(output, /<!-- EDIT_START -->/);
  assert.match(output, /<!-- EDIT_END -->/);
  assert.match(output, /<script src="\/js\/boot\.js\?v=1"><\/script>/);
  assert.match(output, /<p class="note">Safe content<\/p>/);
});

test('HTML sanitation removes executable markup, event handlers, and unsafe URLs', () => {
  const output = sanitizeAuthorHtml(
    '<div onclick="alert(1)"><img src=x onerror="alert(2)">' +
      '<a href="java&#x73;cript:alert(3)">link</a>' +
      '<script>alert(4)</script><script src="//evil.example/x.js"></script>' +
      '<template><script>alert(5)</script></template>' +
      '<svg><animate attributeName="href" values="javascript:alert(6)"></animate></svg>' +
      '<iframe src="https://evil.example"></iframe><object data="x"></object></div>',
  );

  assert.doesNotMatch(
    output,
    /onclick|onerror|javascript:|alert\(|evil\.example|<iframe|<object|<animate/i,
  );
  assert.match(output, /<div><img src="x"><a>link<\/a><template><\/template><svg><\/svg><\/div>/);
});

test('only local JavaScript under /js is trusted', () => {
  assert.equal(isAllowedAuthorScriptSource('/js/boot.js'), true);
  assert.equal(isAllowedAuthorScriptSource('/js/boot.js?v=1'), true);
  assert.equal(isAllowedAuthorScriptSource('/js/fw-events.js'), true);
  assert.equal(isAllowedAuthorScriptSource('https://evil.example/boot.js'), false);
  assert.equal(isAllowedAuthorScriptSource('//evil.example/boot.js'), false);
  assert.equal(isAllowedAuthorScriptSource('/drafts/payload.js'), false);
});

test('style section rejects inner style termination but accepts a wrapped CSS value', () => {
  assert.equal(hasStyleElementEscape('.x { color: red }'), false);
  assert.equal(hasStyleElementEscape('<style>.x { color: red }</style>'), false);
  assert.equal(hasStyleElementEscape('</style><script>alert(1)</script>'), true);
  assert.equal(hasStyleElementEscape('<style>.x { color: red }</style></style>'), true);
});

test('authored pages and draft previews receive a CSP that blocks inline scripts', async () => {
  const globalPolicy = "script-src 'self' 'unsafe-inline'";
  const authored = await injectMeta(
    new Response('<html><head></head><body><!-- EDIT_START --></body></html>', {
      headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': globalPolicy },
    }),
    new URL('https://fswd.wwxx.uk/example.html'),
  );
  const draft = await injectMeta(
    new Response('<html><head></head><body></body></html>', {
      headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': globalPolicy },
    }),
    new URL('https://fswd.wwxx.uk/drafts/example.html'),
  );
  const ordinary = await injectMeta(
    new Response('<html><head></head><body></body></html>', {
      headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': globalPolicy },
    }),
    new URL('https://fswd.wwxx.uk/login.html'),
  );

  assert.match(authored.headers.get('Content-Security-Policy'), /https:\/\/fswd\.wwxx\.uk\/js\//);
  assert.match(draft.headers.get('Content-Security-Policy'), /https:\/\/fswd\.wwxx\.uk\/js\//);
  assert.match(authored.headers.get('Content-Security-Policy'), /unsafe-inline/);
  assert.doesNotMatch(ordinary.headers.get('Content-Security-Policy'), /\/js\//);

  const inlineScripts = readBootWrites()
    .filter((write) => write.startsWith('<script>'))
    .map((write) => write.slice(write.indexOf('>') + 1, write.lastIndexOf('</script>')));
  assert.equal(inlineScripts.length, 2);
  for (const source of inlineScripts) {
    const hash = createHash('sha256').update(source, 'utf8').digest('base64');
    assert.ok(authored.headers.get('Content-Security-Policy').includes("'sha256-" + hash + "'"));
  }
  assert.ok(readBootWrites().some((write) => write.includes('/js/fw-events.js')));
});
