// 幂等地为用到 tc() / ic() 的 .uvue 补上 @/utils/theme.uts 导入。
// theme-hooks.mjs 负责改模板，这里只负责 import，缺什么补什么，已有的一律不动。
// 运行：node tools/theme-imports.mjs
import fs from 'fs';

const DIRS = ['pages', 'components'];
const need = [];

function files(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return files(p);
    return p.endsWith('.uvue') ? [p] : [];
  });
}

for (const f of [...files('pages'), ...files('components'), 'App.uvue']) {
  const src = fs.readFileSync(f, 'utf8');
  const usesTc = /\btc\(/.test(src);
  const usesIc = /\bic\(/.test(src);
  if (!usesTc && !usesIc) continue;
  if (src.indexOf('@/utils/theme.uts') >= 0) {
    console.log('已有导入', f);
    continue;
  }
  const names = [];
  if (usesTc) names.push('tc');
  if (usesIc) names.push('ic');
  // 另外收集从 theme.uts 显式调用的其它助手（pick / isLight / chooseTheme 等）
  for (const extra of ['pick', 'isLight', 'chooseTheme', 'applyNativeTheme', 'THEME_LIGHT', 'THEME_DARK']) {
    const rx = new RegExp('(^|[^\\w.$])' + extra + '\\(', 'm');
    const rxConst = new RegExp('(^|[^\\w.$])' + extra + '[^\\w]', 'm');
    if (extra == 'THEME_LIGHT' || extra == 'THEME_DARK') {
      if (rxConst.test(src)) names.push(extra);
    } else if (rx.test(src)) names.push(extra);
  }
  const idx = src.indexOf('<script setup lang="uts">');
  if (idx < 0) { console.log('跳过（无 script setup）', f); continue; }
  const insertAt = idx + '<script setup lang="uts">'.length;
  const line = `\n\timport { ${[...new Set(names)].join(', ')} } from '@/utils/theme.uts'`;
  fs.writeFileSync(f, src.slice(0, insertAt) + line + src.slice(insertAt), 'utf8');
  need.push(f);
  console.log('补导入', f, '=>', [...new Set(names)].join(', '));
}
console.log('共处理', need.length, '个文件');
