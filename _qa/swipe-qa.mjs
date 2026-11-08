// 滑动交互 QA：用 CDP 真实注入 touch 序列，抓"手指还按在屏幕上"的中途帧，
// 验证预览层是否可见、位移是否跟手、松手后的提交/回弹、纵向滚动与点击是否被误伤。
// 用法：node _qa/swipe-qa.mjs
import fs from 'node:fs'

const BASE = 'http://localhost:5173/'
const urlOf = path => BASE + '?qa=' + Date.now() + '#' + path
const W = 390, H = 844

const list = await (await fetch('http://localhost:9222/json/list')).json()
const page = list.find(t => t.type === 'page')
if (!page) throw new Error('no page target')
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
const errors = []
ws.addEventListener('message', e => {
  const msg = JSON.parse(e.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
  } else if (msg.method === 'Runtime.exceptionThrown' || (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error')) {
    errors.push(msg)
  }
})
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const callId = ++id
  pending.set(callId, { resolve, reject })
  ws.send(JSON.stringify({ id: callId, method, params }))
})
const evl = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value
const sleep = ms => new Promise(r => setTimeout(r, ms))

await send('Page.enable')
await send('Runtime.enable')
await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })

async function shot(name) {
  const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  fs.writeFileSync(`_qa/swipe-${name}.png`, Buffer.from(img.data, 'base64'))
}

// 页面上能反映滑动状态的一切都在 DOM 上：轨道/预览层的 transform、Tab 栏高亮、预览层文字量
const probe = () => evl(`(() => {
  const q = s => document.querySelector(s);
  const tx = el => {
    if (!el) return null;
    const m = getComputedStyle(el).transform;
    if (!m || m === 'none') return null;
    const n = m.match(/(-?\\d+(?:\\.\\d+)?)/g);
    return n ? Math.round(Number(n[4])) : null;
  };
  const track = q('.shell-track'), ghost = q('.swipe-ghost');
  const active = q('.nav-label-active');
  return {
    hash: location.hash,
    tab: active ? active.innerText.trim() : null,
    scrollY: Math.round(scrollY),
    trackTx: tx(track),
    trackClass: track ? track.className : null,
    ghostTx: tx(ghost),
    ghostChars: ghost ? ghost.innerText.replace(/\\s+/g, '').length : 0,
    ghostHead: ghost ? (ghost.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 22) : null,
    pageTx: tx(q('.page-content')),
    mask: !!q('.modal-mask'),
  };
})()`)

const touch = (type, x, y) => send('Input.dispatchTouchEvent', {
  type,
  touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }]
})

let cur = { x: 0, y: 0 }
const press = async (x, y) => { cur = { x, y }; await touch('touchStart', x, y); await sleep(50) }
async function glide(x, y, steps = 10, gap = 18) {
  for (let i = 1; i <= steps; i++) {
    await touch('touchMove', Math.round(cur.x + (x - cur.x) * i / steps), Math.round(cur.y + (y - cur.y) * i / steps))
    await sleep(gap)
  }
  cur = { x, y }
}
const lift = async () => { await touch('touchEnd', 0, 0); await sleep(30) }
// 一帧完整的"按下—拖动—抬起"，用于中途断言
async function swipe(x, y, steps = 10, gap = 18) { await press(x, y); await glide(x, y, steps, gap) }

const results = []
const check = (name, ok, detail) => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} :: ${JSON.stringify(detail)}`)
}
const near = (a, b, tol) => a !== null && Math.abs(a - b) <= tol

async function openShell(tab) {
  await send('Page.navigate', { url: urlOf(tab ? `/pages/shell/shell?tab=${tab}` : '/pages/shell/shell') })
  await sleep(3800)
  let s = await probe()
  if (String(s.hash).indexOf('login') >= 0) {
    await evl(`(() => { const b = document.querySelector('.login-btn'); if (b) b.click(); return !!b })()`)
    await sleep(3200)
    await send('Page.navigate', { url: urlOf(tab ? `/pages/shell/shell?tab=${tab}` : '/pages/shell/shell') })
    await sleep(3600)
    s = await probe()
  }
  return s
}

// —— 1. 左滑下一个：中途可见 + 两段跟手 + 提交落位 ——
console.log('初始', JSON.stringify(await openShell('home')))
await swipe(300, 420, 0)
await glide(210, 420)
const mid = await probe()
await shot('1-mid-left')
check('左滑中途预览层已挂载且是明细页', mid.ghostChars > 20 && /明细|来处/.test(String(mid.ghostHead)), mid)
check('左滑中途轨道跟手 -90', near(mid.trackTx, -90, 14), { trackTx: mid.trackTx })
check('左滑中途预览层紧贴右侧、无重叠无缝', near(mid.ghostTx, mid.trackTx + W, 14), { ghostTx: mid.ghostTx, trackTx: mid.trackTx })
await glide(60, 420)
const near2 = await probe()
await shot('2-near-left')
check('继续拖到 -240 仍然跟手', near(near2.trackTx, -240, 14) && near(near2.ghostTx, near2.trackTx + W, 14), near2)
await lift()
await sleep(120)
const snap = await probe()
await shot('3-snap')
check('松手后补完整屏（预览层落位为 0）', snap.ghostTx === null || near(snap.ghostTx, 0, 60), snap)
await sleep(1000)
const after = await probe()
check('左滑落位到明细', after.tab === '明细', after)
check('提交后预览层拆除、轨道不留 transform', after.ghostChars === 0 && after.trackTx === null && after.trackClass === 'shell-track', after)

// —— 2. 右滑回上一个 ——
await press(90, 420)
await glide(260, 420)
const midBack = await probe()
await shot('4-mid-right')
check('右滑中途预览层是首页', midBack.ghostChars > 20 && /早上好|Mint\./.test(String(midBack.ghostHead)), midBack)
check('右滑中途预览层紧贴左侧', near(midBack.ghostTx, midBack.trackTx - W, 14), midBack)
await lift()
await sleep(1000)
const homeAgain = await probe()
check('右滑回到首页', homeAgain.tab === '首页' && homeAgain.ghostChars === 0, homeAgain)

// —— 3. 幅度不够 → 回弹，不换页 ——
await press(300, 420)
await glide(230, 420, 6)
const smallMid = await probe()
await lift()
await sleep(800)
const bounced = await probe()
check('小幅左滑只回弹不换页', smallMid.ghostChars > 0 && bounced.tab === '首页' && bounced.trackTx === null && bounced.ghostChars === 0, { smallTx: smallMid.trackTx, after: bounced.tab, afterGhost: bounced.ghostChars })

// —— 4. 首页右滑：没有上一个 → 橡皮筋，不挂预览层 ——
// 起点刻意离开屏幕左缘：Chromium 会把"从左缘起手的右滑"当成系统级后退手势，
// 直接在历史上后退一格，测的就不是我们的手势了（真机小程序没有这回事）。
await press(150, 420)
await glide(360, 420, 14)
const edge = await probe()
await shot('5-edge-rubber')
check('首页右滑走橡皮筋（位移被压缩、无预览层）', edge.ghostChars === 0 && edge.trackTx > 20 && edge.trackTx < 130, edge)
await lift()
await sleep(800)
const edgeAfter = await probe()
check('橡皮筋后回到首页', edgeAfter.tab === '首页' && edgeAfter.trackTx === null && edgeAfter.hash.indexOf('shell') >= 0, edgeAfter)

// —— 5. 纵向滚动照常，不被判成切页 ——
await press(200, 560)
await glide(200, 220, 12, 14)
const scrollMid = await probe()
await lift()
await sleep(400)
const scrollAfter = await probe()
check('纵向拖动不触发切页、页面照常滚动', scrollMid.ghostChars === 0 && scrollMid.trackTx === null && scrollAfter.scrollY > 40 && scrollAfter.tab === '首页', { scrollY: scrollAfter.scrollY })

// —— 6. 连滑两页，不留残影 ——
await openShell('home')
await press(320, 420); await glide(60, 420, 14); await lift(); await sleep(700)
const hop1 = await probe()
await press(320, 420); await glide(60, 420, 14); await lift(); await sleep(900)
const hop2 = await probe()
check('连滑两页落到统计、无预览层残留', hop1.tab === '明细' && hop2.tab === '统计' && hop2.ghostChars === 0 && hop2.trackTx === null, { hop1: hop1.tab, hop2: hop2.tab, ghost: hop2.ghostChars })

// —— 7. Tab 栏点击照常（手势没抢走点击） ——
const tapped = await evl(`(() => { const items=[...document.querySelectorAll('.tab-item')]; const hit=items.find(el=>(el.innerText||'').indexOf('预算')>=0); if(!hit) return 'MISSING'; hit.click(); return 'OK' })()`)
await sleep(1200)
const tapAfter = await probe()
check('Tab 栏点击仍能切页', tapped === 'OK' && tapAfter.tab === '预算', { tapped, tab: tapAfter.tab })

// —— 8. 预算面板打开时锁住滑动 ——
const sheetBtn = await evl(`(() => { const hit = document.querySelector('.add-budget'); if (!hit) return 'MISSING'; hit.click(); return 'OK' })()`)
await sleep(900)
const locked = await probe()
await press(300, 300)
await glide(120, 300, 12)
const lockedMid = await probe()
await shot('6-budget-sheet-locked')
await lift()
await sleep(600)
const lockedAfter = await probe()
check('预算面板打开时不切页（全局锁生效）', sheetBtn === 'OK' && locked.mask && lockedMid.ghostChars === 0 && lockedMid.trackTx === null && lockedAfter.tab === '预算', { sheetBtn, mask: locked.mask, trackTx: lockedMid.trackTx, after: lockedAfter.tab })

// —— 9. 面板关掉后滑动恢复（锁必须被清除）：预算是最后一个 Tab，用右滑回统计 ——
await evl(`(() => { const m = document.querySelector('.modal-mask'); if (m) m.click(); return !!m })()`)
await sleep(800)
const reopened = await probe()
await press(150, 420); await glide(360, 420, 14); await lift(); await sleep(1100)
const rel = await probe()
check('关闭面板后滑动切页恢复、锁已清除', reopened.mask === false && rel.tab === '统计', { before: reopened.tab, after: rel.tab })

// —— 10. 子页面右滑返回 ——
const shellEntry = await openShell('home')
const toSettings = await evl(`(() => { const el = document.querySelector('.avatar-mint'); if (!el) return 'MISSING'; el.click(); return 'OK' })()`)
await sleep(3000)
const inSub = await probe()
await press(150, 430)
await glide(360, 430, 14)
const backMid = await probe()
await shot('7-subpage-back-drag')
check('子页面右滑跟手位移', toSettings === 'OK' && inSub.hash.indexOf('settings') >= 0 && backMid.pageTx !== null && backMid.pageTx > 120, { enter: toSettings, hash: inSub.hash, pageTx: backMid.pageTx })
await lift()
await sleep(2200)
const backDone = await probe()
check('子页面右滑返回到进入前的壳层历史条目', backDone.hash === shellEntry.hash && backDone.tab !== null, { expect: shellEntry.hash, got: backDone.hash, tab: backDone.tab })

if (errors.length) {
  console.log('--- 运行时异常 ---')
  for (const e of errors.slice(0, 8)) console.log(JSON.stringify(e.params).slice(0, 500))
} else {
  console.log('无运行时异常')
}
const failed = results.filter(r => !r.ok)
console.log(`\n合计 ${results.length} 项，失败 ${failed.length} 项`, failed.map(f => f.name).join(' / '))
ws.close()
process.exit(failed.length ? 1 : 0)
