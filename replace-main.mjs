import fs from 'fs';
import { globSync } from 'glob';

const files = globSync('**/*.html', { 
  ignore: ['node_modules/**', 'drafts/**', 'local--files/**', '**/playwright-report/**', '**/test-results/**'] 
});

console.log(`找到 ${files.length} 个 HTML 文件，开始处理...`);

let replacedCount = 0;

files.forEach(file => {
  // 1. 读取文件，清理可能存在的 BOM 头
  let content = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  
  const startTag = '<main class="page-container">';
  const startIdx = content.indexOf(startTag);
  
  if (startIdx === -1) return; // 如果没找到，跳过

  // 2. 从开始标签之后扫描，计算 div 的嵌套层级
  let depth = 1; 
  let i = startIdx + startTag.length;
  let matched = false;

  while (i < content.length) {
    if (content.startsWith('<main', i)) {
      depth++;
      i += 5; 
    } else if (content.startsWith('</main>', i)) {
      depth--;
      i += 7; 
      if (depth === 0) {
        // 3. 找到匹配的闭合标签了！
        const endIdx = i - 6; 
        const before = content.slice(0, startIdx);
        const inner = content.slice(startIdx + startTag.length, endIdx);
        const after = content.slice(endIdx + 6);
        
        // 4. 精准拼接，不改变内外任何多余字符
        content = before + '<main class="page-container">' + inner + '</main>' + after;
        matched = true;
        break;
      }
    } else {
      i++;
    }
  }

  if (matched) {
    fs.writeFileSync(file, content, 'utf8');
    console.log(`✅ 已安全替换: ${file}`);
    replacedCount++;
  }
});

console.log(`\n处理完成！共修改了 ${replacedCount} 个文件。`);