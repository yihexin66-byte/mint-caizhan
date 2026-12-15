// 验证「切 Tab 不再重播入场动效」这套改动在像素层面是否成立。
// 现在 HBuilderX 发行要重新登录，跑不了真实产物，所以这里用 CDP 把改动等价注入到
// 已发行的页面上：注入 .no-enter 关动画的规则，再用 MutationObserver 模拟编译后
// 「新挂载的根节点自带 no-enter」这件事。验的是机制，不是产物，正式包仍要重新发行。
// 用法：node _qa/tab-flash-fix-qa.mjs [cdpPort] [tabIndex]
import fs from 'node:fs'

const port = Number(process.argv[2] || 9223)
const TAB_INDEX = Number(process.argv[3] ?? 3)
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
  if (r.exceptionDetails) console.log('EVAL ERR', JSON.stringify(r.exceptionDetails).slice(0, 200))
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

await send('Page.navigate', { url: BASE + '?fx=' + Date.now() + '#/pages/shell/shell' })
await sleep(5000)

async function sample(mode) {
  const out = await evl(`(async () => {
    const SEL = '.enter-fade, .enter-rise, .enter-pop, .bar-fill, .trend-bar, .legend-fill, .donut-wrap';
    const hit = [...document.querySelectorAll('.tab-item')][${TAB_INDEX}];
    if (!hit) return { error: 'NO_TAB' };
    if ('${mode}' === 'fixed') {
      const st = document.createElement('style');
      st.textContent = '.no-enter .enter-fade,.no-enter .enter-rise,.no-enter .enter-pop,.no-enter .bar-fill,.no-enter .trend-bar,.no-enter .legend-fill,.donut-wrap.no-enter{animation-name:none !important}';
      document.head.appendChild(st);
      // 编译后是根节点上直接带 no-enter，这里用 MutationObserver 在新子树出现的第一时间补上
      if (!window.__obs) {
        window.__obs = new MutationObserver(ms => {
          for (const m of ms) for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            if (n.classList && n.classList.contains('tab-view')) n.classList.add('no-enter');
            for (const d of n.querySelectorAll ? n.querySelectorAll('.tab-view, .donut-wrap') : []) d.classList.add('no-enter');
          }
        });
        window.__obs.observe(document.querySelector('.shell-track'), { childList: true, subtree: true });
      }
    }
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
          // 位移/缩放用 transform 表达，直接拆 matrix 的数，别在模板字符串里写正则
          const sy = getComputedStyle(el).transform;
          let off = 0;
          if (sy.indexOf('matrix') === 0) {
            const nums = sy.substring(7, sy.length - 1).split(',');
            const sx = Number(nums[0]), syy = Number(nums[3]), tx = Number(nums[4]), ty = Number(nums[5]);
            if (sx < 0.99 || syy < 0.99 || tx !== 0 || ty !== 0) off = 1;
          }
          if (o < 0.06) blank++; else if (o < 0.94 || off) dim++; else full++;
        }
        window.__tl.push({ t: Math.round(performance.now() - t0), n: nodes.length, blank, dim, full });
        if (performance.now() - t0 < 900) requestAnimationFrame(tick); else res();
      };
      requestAnimationFrame(tick);
    });
    return { nodes: window.__tl.length ? window.__tl[0].n : 0 };
  })()`)
  return { out, tl: await evl(`window.__tl`) }
}

function summarize(label, tl) {
  const buckets = new Map()
  for (const f of tl) {
    const key = Math.floor(f.t / 50) * 50
    const cur = buckets.get(key)
    if (!cur || f.blank + f.dim > cur.blank + cur.dim) buckets.set(key, f)
  }
  console.log(`\n[${label}]  节点=${tl[0]?.n}  t(ms)  全透明  未落定`)
  for (const key of [...buckets.keys()].sort((a, b) => a - b)) {
    const f = buckets.get(key)
    console.log(`            ${String(f.t).padStart(4)}  ${String(f.blank).padStart(6)}  ${String(f.blank + f.dim).padStart(6)}  ${'█'.repeat(f.blank)}${'▒'.repeat(f.dim)}`)
  }
  const peak = Math.max(...tl.map(f => f.blank))
  const lastMoving = [...tl].reverse().find(f => f.blank + f.dim > 0)
  const settled = lastMoving ? lastMoving.t : 0
  console.log(`  → 峰值全透明 ${peak}/${tl[0]?.n}，${settled}ms 后才完全没有动效`)
  return { peak, settled }
}

// 回到未修复状态：先滚一次让首屏入场放完，再直接采样
const before = await sample('raw')
const b = summarize('修复前', before.tl)
await shot('flash-fix-before')

// 重新加载，清掉上一轮挂载的视图，再打补丁采一次
await send('Page.navigate', { url: BASE + '?fx2=' + Date.now() + '#/pages/shell/shell' })
await sleep(5000)
const after = await sample('fixed')
const a = summarize('修复后（注入 .no-enter 机制）', after.tl)
await shot('flash-fix-after')

console.log('\n=== 结论 ===')
console.log(`修复前：整页最空时有 ${b.peak} 个节点完全不透明度过低，动效持续到 ${b.settled}ms`)
console.log(`修复后：${a.peak} 个，${a.settled}ms`)
console.log(a.peak === 0 && a.settled <= 50 ? 'PASS 切 Tab 不再出现「先空白再浮现」' : 'FAIL 仍有残留动效')
process.exit(a.peak === 0 && a.settled <= 50 ? 0 : 1)
