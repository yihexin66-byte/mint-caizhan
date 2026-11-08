// 主题接线：把根节点 class 换成 tc('…')，图标路径换成 ic('…')，并补上 utils/theme.uts 的引入。
// 只做机械替换，不改任何布局与逻辑；跑完请人工过一遍 diff。
// 运行：node tools/theme-hooks.mjs [--write]
import fs from 'fs';
import path from 'path';

const ROOT = 'C:/Users/windows/Documents/HBuilderProjects/Mint 个人财务管家';
const WRITE = process.argv.indexOf('--write') >= 0;

const files = [];
['components', 'pages'].forEach(dir => {
  const base = path.join(ROOT, dir);
  for (const name of fs.readdirSync(base)) {
    const p = path.join(base, name);
    if (fs.statSync(p).isDirectory()) {
      for (const sub of fs.readdirSync(p)) if (sub.endsWith('.uvue')) files.push(path.join(p, sub));
    } else if (name.endsWith('.uvue')) files.push(p);
  }
});

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const end = src.indexOf('</template>');
  if (end < 0) continue;
  let head = src.slice(0, end);
  const tail = src.slice(end);
  let useTc = false;
  let useIc = false;

  // 1) 根节点：class="x" → :class="tc('x')"（只认 <template> 之后第一行，动态根节点的文件手写处理）
  const lines = head.split('\n');
  if (/^\s*<view class="[^"]+"/.test(lines[1] || '')) {
    lines[1] = lines[1].replace(/^(\s*)<view class="([^"]+)"/, (m, ind, cls) => {
      useTc = true;
      return ind + '<view :class="tc(\'' + cls + '\')"';
    });
    head = lines.join('\n');
  }

  // 2) 模板里的静态图标路径
  head = head.replace(/(\s)src="(\/static\/[^"]+\.png)"/g, (m, sp, p) => {
    useIc = true;
    return sp + ':src="ic(\'' + p + '\')"';
  });
  head = head.replace(/(\s)icon="(\/static\/[^"]+\.png)"/g, (m, sp, p) => {
    useIc = true;
    return sp + ':icon="ic(\'' + p + '\')"';
  });

  // 3) 已经是绑定表达式的图标（头像/云端图片除外），套一层 ic()
  head = head.replace(/:src="([^"]+)"/g, (m, expr) => {
    if (expr.indexOf('ic(') >= 0) return m;
    if (expr.indexOf('avatarUrl') >= 0 || expr.indexOf('session.') >= 0) return m;
    if (expr.indexOf('/static/icons/') < 0 && expr.indexOf('props.icon') < 0 && expr.indexOf('item.icon') < 0) return m;
    useIc = true;
    return ':src="ic(' + expr + ')"';
  });

  const names = [];
  if (useTc) names.push('tc');
  if (useIc) names.push('ic');
  let out = head + tail;
  if (names.length && out.indexOf('@/utils/theme.uts') < 0) {
    out = out.replace('<script setup lang="uts">\n', '<script setup lang="uts">\n\timport { ' + names.join(', ') + " } from '@/utils/theme.uts'\n");
  }

  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const changed = out !== src;
  console.log((changed ? '改 ' : '  ') + rel, names.join('+') || '-', (head.match(/ic\(/g) || []).length);
  if (changed && WRITE) fs.writeFileSync(file, out, 'utf8');
}
