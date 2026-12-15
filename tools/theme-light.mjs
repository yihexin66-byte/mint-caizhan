// 深色 → 浅色主题覆盖规则生成器。
//
// 做法：扫描每个 .uvue 的 <style> 块，把单类选择器里的颜色按"深色令牌 → 浅色令牌"
// 规则重映射，生成 `.theme-light SEL { ... }` 覆盖块，追加回同一个文件的 <style> 末尾。
// 深色样式一行不改，浅色只在同一处就近派生，两边不会走散。
//
// 运行：node tools/theme-light.mjs --print   只看输出
//       node tools/theme-light.mjs --write   写回文件（已有生成段则整段替换，可反复重跑）
import fs from 'fs';
import path from 'path';

const ROOT = 'C:/Users/windows/Documents/HBuilderProjects/Mint 个人财务管家';
const WRITE = process.argv.indexOf('--write') >= 0;
const PRINT = process.argv.indexOf('--print') >= 0;

// —— 浅色主题基准 ——
const INK = [29, 33, 28];        // 正文墨色
const LINE = [25, 45, 36];       // 描边 / 分割 / 轨道
const WASH = [25, 45, 36];       // 小控件底（比卡面略深）
const SHADOW = [23, 48, 36];     // 投影
const PAPER = [255, 255, 255];   // 卡面
const PAGE = [244, 247, 242];    // 页面底
const MINT = [20, 116, 82];      // 浅底强调绿（文字/描边/染色）
const AMBER = [171, 99, 24];
const CORAL = [190, 74, 40];
const MINT_FILL = null;          // 实底薄荷保持原色：品牌色，两个主题同一块绿
const AMBER_FILL = [197, 122, 40];
const CORAL_FILL = [201, 85, 47];

// 需要人工判断的类：轨道/分割线/点，浅色下要"陷进去"而不是浮白。
const WASH_RX = /(track|divider|sep|line|dot|handle|hair|grid|rule|toggle|slot|well|tick|orbit)/;
// 大面积纸面：卡片、弹层、面板。
const PAPER_RX = /(card|sheet|dialog|panel|modal|surface|bubble|preview|insight|onboarding|hero)/;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const hex = c => '#' + c.map(x => Math.round(clamp(x, 0, 255)).toString(16).padStart(2, '0')).join('');
const rgbStr = (c, a) => (a === undefined || a >= 0.999) ? hex(c) : 'rgba(' + c.join(',') + ',' + (Math.round(a * 1000) / 1000) + ')';
const norm = s => s.replace(/\s+/g, '').toLowerCase();

function parseToken(token) {
  const t = norm(token);
  if (t.startsWith('#')) {
    const h = t.slice(1);
    const body = h.length === 3 ? h.split('').map(c => c + c).join('') : h.slice(0, 6);
    const alpha = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { rgb: [0, 2, 4].map(i => parseInt(body.slice(i, i + 2), 16)), alpha, key: '#' + body };
  }
  const m = t.match(/rgba?\(([^)]*)\)/);
  if (!m) return null;
  const p = m[1].split(',').map(x => parseFloat(x));
  return { rgb: [p[0], p[1], p[2]], alpha: p.length > 3 ? p[3] : 1, key: t };
}

function hsl(c) {
  const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s, l };
}

// 按色相归类：薄荷 / 琥珀 / 珊瑚 / 冷蓝（极光单独手写）；亮度高但饱和度低的算"亮中性"（奶油白、雾白）。
function family(token) {
  const p = parseToken(token);
  if (!p) return null;
  const { h, s, l } = hsl(p.rgb);
  let f = 'neutral';
  const brightNeutral = l >= 0.85 && s <= 0.5;
  if (!brightNeutral && s > 0.18 && l > 0.35) {
    if (h >= 85 && h <= 200) f = 'mint';
    else if (h > 200 && h <= 265) f = 'blue';
    else if (h > 20 && h <= 55) f = 'amber';
    else f = 'coral';
  }
  return { rgb: p.rgb, alpha: p.alpha, l, s, f };
}

const kindOf = prop => prop.indexOf('background') === 0 ? 'bg'
  : prop === 'box-shadow' ? 'shadow'
  : prop.indexOf('border') === 0 ? 'border' : 'color';

function remap(token, prop, selector) {
  const p = family(token);
  if (!p) return token;
  const { rgb: c, alpha: a, l, s, f } = p;
  const kind = kindOf(prop);
  const isPaperEl = PAPER_RX.test(selector);
  const isWashEl = WASH_RX.test(selector);

  // 极光/冷蓝只在手写覆盖里处理，避免自动生成出不合时宜的蓝色块。
  if (f === 'blue') return token;

  // 近黑：深色主题的面，浅色系一律换成纸或页面底色。
  if (f === 'neutral' && l < 0.16) {
    if (kind === 'color') return rgbStr(INK, a);
    if (kind === 'shadow') return rgbStr(SHADOW, clamp(a * 0.26, 0.03, 0.13));
    if (kind === 'border') return rgbStr(LINE, clamp(a, 0.08, 0.14));
    if (kind === 'bg') {
      const pure = c[0] === c[1] && c[1] === c[2];                          // 纯黑=遮罩/凹槽，带色=面
      if (pure) return rgbStr([24, 40, 32], clamp(a * 0.45, 0.05, 0.34));
      if (norm(token) === '#060807') return rgbStr(PAGE, a);                // 页面底
      if (a <= 0.25) return rgbStr(WASH, 0.05);
      if (a < 0.7) return rgbStr(PAPER, 0.72);
      return rgbStr(PAPER, 0.97);
    }
  }
  // 亮中性（奶白、雾白）：深色下是"光"，浅色下是"纸"或"墨"。
  if (f === 'neutral' && l > 0.72) {
    if (kind === 'color') return rgbStr(INK, clamp(a, 0.22, 1));
    if (kind === 'border') return rgbStr(LINE, clamp(a * 1.15, 0.08, 0.2));
    if (kind === 'shadow') return a <= 0.3 ? rgbStr(LINE, 0.09) : rgbStr(PAPER, a);
    if (kind === 'bg') {
      if (prop === 'background-image') return token;                     // 渐变里的白光保持不变
      // 类名以 -ink 结尾的小色块（图例点）语义是"墨色本身"，浅色下要落在纸上看得见，
      // 不能跟着 track/dot 的凹槽规则一起陷进白底。
      if (/-ink$/.test(selector)) return rgbStr(INK, a);
      if (a >= 0.6) return /ink/.test(selector) ? rgbStr(INK, a) : rgbStr(PAPER, a);
      if (isWashEl) return rgbStr(LINE, 0.10);
      if (isPaperEl) return rgbStr(PAPER, 0.92);
      return rgbStr(WASH, 0.055);
    }
    return token;
  }
  // 中灰（少见），按原样保留。
  if (f === 'neutral') return token;

  const deep = f === 'mint' ? MINT : f === 'amber' ? AMBER : CORAL;
  const fill = f === 'mint' ? c : f === 'amber' ? AMBER_FILL : CORAL_FILL;

  if (kind === 'color') return rgbStr(deep, clamp(a * 1.05, 0.6, 1));
  if (kind === 'shadow') return rgbStr(deep, clamp(a * 0.55, 0.04, 0.2));
  if (kind === 'border') return rgbStr(deep, clamp(a * 1.1, 0.12, 0.3));
  if (a <= 0.45) return rgbStr(deep, clamp(a * 0.8, 0.04, 0.22));       // 深色下的染色 → 浅底淡墨染
  return rgbStr(fill, a);                                                // 实底：薄荷保持，暖色略压深
}

const COLOR_TEST = /#[0-9A-Fa-f]{3,8}\b|rgba?\([^)]*\)/;
const COLOR_ALL = /#[0-9A-Fa-f]{3,8}\b|rgba?\([^)]*\)/g;

function collectFiles() {
  const out = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        if (['unpackage', '_qa', 'node_modules', '.git', 'tools', 'uniCloud-alipay'].indexOf(name) >= 0) continue;
        walk(p);
      } else if (name.endsWith('.uvue')) out.push(p);
    }
  })(ROOT);
  return out;
}

// 去掉注释与 @keyframes，剩下纯规则表
function stripNoise(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    if (css[i] === '/' && css[i + 1] === '*') { const e = css.indexOf('*/', i); i = e < 0 ? css.length : e + 2; continue; }
    if (css.slice(i).startsWith('@keyframes')) {
      let depth = 0, j = css.indexOf('{', i);
      while (j < css.length) {
        if (css[j] === '{') depth++;
        else if (css[j] === '}') { depth--; if (depth === 0) { j++; break; } }
        j++;
      }
      i = j; continue;
    }
    out += css[i]; i++;
  }
  return out;
}

function rulesOf(css) {
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const decls = [];
    const dre = /([-a-zA-Z]+)\s*:\s*([^;]+)/g;
    let d;
    while ((d = dre.exec(m[2]))) decls.push({ prop: d[1].trim(), value: d[2].trim() });
    rules.push({ selector: m[1].trim(), decls });
  }
  return rules;
}

// 这些类由手写覆盖负责（极光本身、以及无法靠映射得到的窗口级规则）
const MANUAL = ['.aurora', '.page', '.status-spacer'];

// 少数类没法靠颜色映射得到合理结果：4px 的"提醒线"标记是信息，不是装饰，
// 按凹槽规则算出来只有 10% 墨，落在白卡上等于消失。这里点名固定值。
const FORCE = {
  '.hero-threshold-dot': { 'background-color': 'rgba(25,45,36,0.28)' },
  '.budget-threshold-dot': { 'background-color': 'rgba(25,45,36,0.28)' },
  // 开关开启态是品牌实绿，两个主题同色；必须显式派生，否则会被 .theme-light .toggle 的凹槽底色按权重压回灰色
  '.toggle-on': { 'background-color': '#6FD9A9', 'box-shadow': 'rgba(255,255,255,0.35)' }
};

// 根节点自身带 theme-light（tc() 把类加在同一个元素上），这类规则必须写成
// .theme-light.x 复合形式；写成 .theme-light .x 的话后代选择器匹配不到自己。
function rootClasses(src) {
  const line = src.split('\n')[1] || '';
  const m = line.match(/tc\('([^']*)'\)/);
  if (!m) return new Set();
  return new Set(m[1].split(/\s+/).filter(Boolean).map(c => '.' + c));
}

for (const file of collectFiles()) {
  const src = fs.readFileSync(file, 'utf8');
  const roots = rootClasses(src);
  const m = src.match(/<style[^>]*>([\s\S]*?)<\/style>/);
  if (!m) continue;
  const css = stripNoise(m[1]);
  const seen = new Set();
  const block = [];
  for (const rule of rulesOf(css)) {
    const sels = rule.selector.split(',').map(s => s.trim());
    const keep = sels.filter(s => /^\.[a-zA-Z0-9_-]+$/.test(s) && MANUAL.indexOf(s) < 0 && !s.startsWith('.aurora'));
    if (!keep.length) continue;
    const selector = keep[0];
    const decls = [];
    for (const d of rule.decls) {
      if (!COLOR_TEST.test(d.value)) continue;
      let next = d.value.replace(COLOR_ALL, t => remap(t, d.prop, selector));
      const forced = FORCE[selector] ? FORCE[selector][d.prop] : null;
      if (forced) next = d.value.replace(COLOR_ALL, () => forced);
      if (!forced && norm(next) === norm(d.value)) continue;
      const key = keep.join('|') + '|' + d.prop;
      if (seen.has(key)) continue;
      seen.add(key);
      decls.push('  ' + d.prop + ': ' + next + ';');
    }
    if (!decls.length) continue;
    const prefixed = keep.map(s => roots.has(s) ? '.theme-light' + s : '.theme-light ' + s);
    block.push(prefixed.join(', ') + ' {\n' + decls.join('\n') + '\n}');
  }
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const text = '\n\t/* 浅色主题覆盖：由 tools/theme-light.mjs 依上方深色规则派生，改深色后请重跑生成器，别手改这一段 */\n'
    + block.join('\n\n') + '\n';
  if (!block.length) { console.log('——', rel, '0 条'); continue; }
  if (PRINT) console.log('—— ' + rel + ' (' + block.length + ' 条)\n' + text);
  else console.log('——', rel, block.length, '条');
  if (WRITE) {
    const marker = '由 tools/theme-light.mjs';
    const styleEnd = m.index + m[0].lastIndexOf('</style>');
    const found = src.indexOf(marker);
    // 生成段以一条注释开头：从注释起点一路替换到 </style>，改完深色可以直接重跑
    const cut = found >= 0 ? src.lastIndexOf('/*', found) : styleEnd;
    const before = found >= 0 ? '   覆盖块已重写' : '   覆盖块已追加';
    console.log(before, rel, block.length, '条');
    fs.writeFileSync(file, src.slice(0, cut) + text + '\t' + src.slice(styleEnd), 'utf8');
  }
}
