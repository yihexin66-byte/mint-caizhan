// 取色器：把 PNG 以 data URL 画进 canvas，按归一化坐标取样，验证「浅色页底为什么发暗」的合成色。
// 用法：node _qa/veil-probe.mjs <png路径> [png路径2 ...]        默认取样点
//       node _qa/veil-probe.mjs -p 0.5,0.946,退出登录行 a.png   追加自定义归一化取样点（可重复）
import fs from 'node:fs'
const argv = process.argv.slice(2)
const extra = []
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '-p') { const [x, y, n] = (argv[i + 1] || ',,').split(','); extra.push([n || `${x},${y}`, +x, +y]); argv.splice(i, 2); i-- }
}
const files = argv.filter(a => a.length)
const PORT = 9223
const list = await (await fetch(`http://localhost:${PORT}/json/list`)).json()
const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl)
let id = 0; const pending = new Map()
ws.addEventListener('message', e => { const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result) } })
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
const send = (method, params = {}) => new Promise((resolve, reject) => { const c = ++id; pending.set(c, { resolve, reject }); ws.send(JSON.stringify({ id: c, method, params })) })
const evlRaw = async x => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300)); return r.result?.value }
const evl = async x => (await evlRaw(x))
await send('Page.enable'); await send('Runtime.enable')
await send('Page.navigate', { url: 'about:blank' }); await new Promise(r => setTimeout(r, 1200))

// 归一化取样点：页底、卡片面、行图标、开关、文字
const POINTS = [
  ['页底(标题下方)', 0.50, 0.30], ['页底(两卡之间)', 0.50, 0.79], ['页底(右上)', 0.90, 0.12],
  ['卡片面', 0.60, 0.24], ['行图标块', 0.13, 0.41], ['主题分段控件', 0.78, 0.49],
  ['开关轨道', 0.83, 0.72], ['标题文字', 0.10, 0.34],
]
for (const file of files) {
  const b64 = fs.readFileSync(file).toString('base64')
  const res = await evl(`(async () => {
    const img = new Image(); img.src = 'data:image/png;base64,${b64}';
    await new Promise((r, j) => { img.onload = r; img.onerror = () => j('bad') });
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const px = (nx, ny) => { const d = g.getImageData(Math.round(img.width * nx), Math.round(img.height * ny), 1, 1).data; return [d[0], d[1], d[2]] };
    const lum = p => Math.round(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]);
    // 全图亮度直方图（分 8 档），看整体压暗程度
    const hist = new Array(8).fill(0); const step = 3;
    const all = g.getImageData(0, 0, img.width, img.height).data;
    for (let i = 0; i < all.length; i += 4 * step) { const l = lum([all[i], all[i + 1], all[i + 2]]); hist[Math.min(7, Math.floor(l / 32))]++ }
    const total = hist.reduce((a, b) => a + b, 0);
    const PTS = ${JSON.stringify(POINTS.concat(extra))};
    return { size: [img.width, img.height], points: PTS.map(([n, x, y]) => [n, px(x, y), lum(px(x, y))]),
      hist: hist.map(v => (100 * v / total).toFixed(1) + '%'), meanLum: Math.round(all.length ? Array.from({ length: 0 }).length : 0) };
  })().catch(e => 'ERR ' + e)`)
  console.log('\n### ' + file.split('/').pop())
  if (!res) { console.log('  取样失败'); continue }
  console.log('  尺寸', res.size.join('×'))
  for (const [n, p, l] of res.points) console.log(`  ${n.padEnd(14)} rgb(${p.join(',')}) 亮度 ${l}`)
  console.log('  亮度分布(暗→亮 8 档)', res.hist.join(' '))
}
ws.close()
