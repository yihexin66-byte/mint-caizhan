// 生成浅色主题需要的墨色图标：
//   nav-*-ink.png —— 底栏未选中态（深色主题用的是奶油白，浅底看不见）
//   cat-*-ink.png —— 分类图标（深色主题是白色 glyph，浅色下换成该分类的深色调）
// 只做 alpha 保留换色，尺寸与形状完全沿用原图。
// 运行：node tools/theme-icons.mjs
import sharp from 'sharp';
import fs from 'fs';

const DIR = 'static/icons';
const NAV_INK = [85, 98, 90];        // 未选中：柔和墨绿灰，选中态仍是深墨
const CATS = {
  food: '#D8844B', transport: '#6A96BD', shopping: '#C8798E', bills: '#9487B5',
  entertainment: '#5EA88B', health: '#CC7969', education: '#74A08F', living: '#B99557',
  gift: '#BC7597', travel: '#61A9B1', other: '#908B81', debt: '#B1835F',
  salary: '#4F9B73', bonus: '#CD9A45', invest: '#698FC6', settlement: '#4E9B7C'
};

// 把分类色压深，保证在白底与浅染色块上都能读。
function deepen(hex) {
  const n = hex.replace('#', '');
  const r = parseInt(n.slice(0, 2), 16) / 255, g = parseInt(n.slice(2, 4), 16) / 255, b = parseInt(n.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
  }
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const L = 0.30, S = Math.max(s, 0.42);
  const c = (1 - Math.abs(2 * L - 1)) * S;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = L - c / 2;
  const seg = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return seg.map(v => Math.round((v + m) * 255));
}

async function tint(src, dest, rgb) {
  const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const buf = Buffer.from(data);
  for (let i = 0; i < buf.length; i += 4) { buf[i] = rgb[0]; buf[i + 1] = rgb[1]; buf[i + 2] = rgb[2]; }
  await sharp(buf, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toFile(dest);
  console.log(dest.replace('static/icons/', ''), info.width + 'x' + info.height, rgb.join(','));
}

for (const name of ['home', 'list', 'chart', 'budget', 'user', 'plus']) {
  await tint(`${DIR}/nav-${name}.png`, `${DIR}/nav-${name}-ink.png`, NAV_INK);
}
for (const key of Object.keys(CATS)) {
  await tint(`${DIR}/cat-${key}.png`, `${DIR}/cat-${key}-ink.png`, deepen(CATS[key]));
}
console.log('墨色图标数：', fs.readdirSync(DIR).filter(f => f.endsWith('-ink.png')).length);
