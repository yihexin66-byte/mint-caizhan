// 页面显示时同步原生窗口底色（pages.json 里写死的是深色），浅色主题才不会在边缘露出黑底。
// 只在已有 onPageShow / onShow 回调开头插一行，并把 applyNativeTheme 补进现有的 theme 导入。
// 运行：node tools/theme-native.mjs
import fs from 'fs';

const targets = [
  ['pages/debt-edit/debt-edit.uvue', 'onPageShow'],
  ['pages/debts/debts.uvue', 'onPageShow'],
  ['pages/rates/rates.uvue', 'onPageShow'],
  ['pages/record-edit/record-edit.uvue', 'onPageShow'],
  ['pages/settings/settings.uvue', 'onPageShow'],
  ['pages/shell/shell.uvue', 'onShow'],
  ['pages/login/login.uvue', 'none'],
];

for (const [file, hook] of targets) {
  let src = fs.readFileSync(file, 'utf8');
  const hasCall = src.indexOf('applyNativeTheme()') >= 0;
  const hasImport = /import \{[^}]*applyNativeTheme[^}]*\} from '@\/utils\/theme\.uts/.test(src);
  if (hasCall && hasImport) { console.log('已接入', file); continue; }

  if (!hasCall) {
    if (hook == 'none') {
      // 登录页没有页面级回调，补一个最小的
      const anchor = '</script>';
      const idx = src.indexOf(anchor);
      src = src.slice(0, idx) + `\n\tonPageShow(() => {\n\t\tapplyNativeTheme()\n\t})\n\n` + src.slice(idx);
    } else {
      const open = `\t${hook}(() => {`;
      const idx = src.indexOf(open);
      if (idx < 0) { console.log('找不到回调', file); continue; }
      const at = idx + open.length;
      src = src.slice(0, at) + `\n\t\tapplyNativeTheme()` + src.slice(at);
    }
  }

  // 导入：优先扩写现有的 theme.uts 导入行，没有就新增一行
  const impRx = /\timport \{ ([^}]*) \} from '@\/utils\/theme\.uts'/;
  if (impRx.test(src)) {
    src = src.replace(impRx, (m, names) => {
      const list = names.split(',').map(s => s.trim()).filter(s => s.length > 0);
      if (!list.includes('applyNativeTheme')) list.push('applyNativeTheme');
      return `\timport { ${list.join(', ')} } from '@/utils/theme.uts'`;
    });
  } else {
    const head = '<script setup lang="uts">';
    const i = src.indexOf(head);
    src = src.slice(0, i + head.length) + `\n\timport { applyNativeTheme } from '@/utils/theme.uts'` + src.slice(i + head.length);
  }

  fs.writeFileSync(file, src, 'utf8');
  console.log('接入', file);
}
