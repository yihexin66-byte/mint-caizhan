// 切 Tab 时的“闪”取证：在真实产物页面上点一次底部 Tab，逐帧记录新页面里
// 入场动画元素的不透明度分布，量化“整页从透明爬上来”持续多久。
// 用法：node _qa/tab-switch-qa.mjs [cdpPort] [tabIndex]
import fs from 'node:fs'

const port = Number(process.argv[2] || 9223)
const TAB_INDEX = Number(process.argv[3] ?? 3) // 首页0 / 记录1 / ＋2 / 统计3 / 预算4
const BASE = 'http://localhost:5173/'

const list = await (await fetch(`http://localhost:${port}/json/list`)).json()
const page = list.find(t => t.type === 'page')
if (!page) throw new Error('no page target')
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
ws.addEventListener('message', e => {
  const msg = JSON.parse(e.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
  }
})
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const callId = ++id
  pending.set(callId, { resolve, reject })
  ws.send(JSON.stringify({ id: callId, method, params }))
})
const evl = async expression => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) console.log('EVAL ERR', r.exceptionDetails.text)
  return r.result?.value
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const shot = async name => {
  const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  fs.writeFileSync(`_qa/${name}.png`, Buffer.from(img.data, 'base64'))
}

await send('Page.enable')
await send('Runtime.enable')
await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })

await send('Page.navigate', { url: BASE + '?sw=' + Date.now() + '#/pages/shell/shell' })
await sleep(5000)
console.log('首屏入场节点数 =', await evl(`document.querySelectorAll('.shell-track .enter-fade, .shell-track .enter-rise, .shell-track .enter-pop').length`))
await shot('flash-0-before')

// 点 Tab 并逐帧采样轨道内入场节点的不透明度
const ok = await evl(`(async () => {
  const SEL = '.enter-fade, .enter-rise, .enter-pop';
  const hit = [...document.querySelectorAll('.tab-item')][${TAB_INDEX}];
  if (!hit) return 'NO_TAB';
  window.__tl = [];
  const t0 = performance.now();
  hit.click();
  await new Promise(res => {
    const tick = () => {
      const track = document.querySelector('.shell-track');
      const nodes = track ? [...track.querySelectorAll(SEL)] : [];
      let blank = 0, dim = 0, full = 0;
      for (const el of nodes) {
        const o = Number(getComputedStyle(el).opacity);
        if (o < 0.06) blank++;
        else if (o < 0.94) dim++;
        else full++;
      }
      window.__tl.push({ t: Math.round(performance.now() - t0), n: nodes.length, blank, dim, full });
      if (performance.now() - t0 < 1000) requestAnimationFrame(tick); else res();
    };
    requestAnimationFrame(tick);
  });
  return 'OK';
})()`)
console.log('采样启动 =', ok)

const tl = await evl(`window.__tl`)
if (!Array.isArray(tl) || tl.length == 0) { console.log('无采样数据'); process.exit(1) }

// 折叠成关键帧：每 33ms 取一帧
const buckets = new Map()
for (const f of tl) {
  const key = Math.floor(f.t / 33) * 33
  const cur = buckets.get(key)
  if (!cur || f.blank + f.dim > cur.blank + cur.dim) buckets.set(key, f)
}
console.log('\n  t(ms)  节点  全透明  半透明  实心')
for (const key of [...buckets.keys()].sort((a, b) => a - b)) {
  const f = buckets.get(key)
  const bar = '█'.repeat(Math.round(f.blank / 2)) + '▒'.repeat(Math.round(f.dim / 2))
  console.log(`  ${String(f.t).padStart(5)}  ${String(f.n).padStart(4)}  ${String(f.blank).padStart(6)}  ${String(f.dim).padStart(6)}  ${String(f.full).padStart(4)}  ${bar}`)
}
const peakBlank = Math.max(...tl.map(f => f.blank))
const blankEnd = (tl.find((f, i) => f.blank == 0 && tl.slice(i).every(x => x.blank == 0)) || {}).t
const dimEnd = (tl.findLast ? tl.findLast(f => f.dim > 0) : [...tl].reverse().find(f => f.dim > 0) || {}).t
console.log(`\n峰值全透明节点 = ${peakBlank} / ${tl[0]?.n ?? '?'}；首次全不透明 @${blankEnd}ms；最后一次仍在动 @${dimEnd}ms`)
console.log(`结论：点击底部 Tab 后页面有 ${dimEnd ?? '?'}ms 处于“文字浮现”状态，其中 ${blankEnd ?? '?'}ms 几乎整页透明。`)

await shot('flash-1-after-settled')
process.exit(0)
