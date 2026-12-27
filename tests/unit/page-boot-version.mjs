import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const skipDirectories = new Set(['.git', 'node_modules', '_ab_check']);
const versions = new Set();

function collectHtml(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skipDirectories.has(entry.name)) {
        files.push(...collectHtml(path.join(directory, entry.name)));
      }
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      files.push(path.join(directory, entry.name));
    }
  }
  return files;
}

const files = collectHtml(root).concat([
  path.join(root, 'functions', 'users', '[uid].js'),
  path.join(root, 'functions', 'api', 'draft', 'index.js'),
]);

for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  const references = Array.from(
    source.matchAll(/<script\b[^>]*\bsrc=["'][^"']*\/js\/boot\.js\?v=([^"'&]+)[^"']*["'][^>]*>/g),
  );
  assert.ok(references.length, path.relative(root, file) + ' must load boot.js');
  for (const reference of references) versions.add(reference[1]);
}

assert.equal(
  versions.size,
  1,
  'all page templates must use one boot.js version to prevent mixed cached modules',
);
