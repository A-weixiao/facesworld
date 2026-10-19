// bundle-codemirror.js
import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// 解决 ESM 下没有 __dirname 的问题
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 你要合并的 CodeMirror 核心和插件列表
const filesToBundle = [
  '/js/vendor/codemirror/codemirror.min.js',
  '/js/vendor/codemirror/xml.min.js',
  '/js/vendor/codemirror/javascript.min.js',
  '/js/vendor/codemirror/css.min.js',
  '/js/vendor/codemirror/htmlmixed.min.js',
  '/js/vendor/codemirror/matchbrackets.min.js',
  '/js/vendor/codemirror/closebrackets.min.js',
  '/js/vendor/codemirror/closetag.min.js',
  '/js/vendor/codemirror/foldcode.min.js',
  '/js/vendor/codemirror/xml-fold.min.js',
  '/js/vendor/codemirror/foldgutter.min.js'
];

// 将所有文件读出来，拼接在一起
let bundleContent = '';
filesToBundle.forEach(file => {
  const filePath = path.join(__dirname, file);
  if (fs.existsSync(filePath)) {
    bundleContent += fs.readFileSync(filePath, 'utf8') + '\n;\n';
  } else {
    console.warn('⚠️ 找不到文件:', filePath);
  }
});

// 写到一个临时文件
const tempFile = path.join(__dirname, 'temp-bundle.js');
fs.writeFileSync(tempFile, bundleContent);

// 使用 esbuild 进行强力压缩
try {
  await esbuild.build({
    entryPoints: [tempFile],
    outfile: path.join(__dirname, './js/vendor/codemirror-all.min.js'),
    minify: true,
    format: 'iife',
  });
  console.log('✅ CodeMirror 合并并压缩完成: js/vendor/codemirror-all.min.js');
} catch (e) {
  console.error('❌ 压缩失败:', e);
}

// 删掉临时文件
if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);