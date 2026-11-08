// 单点复现：子页面右滑返回为什么有时不落地。
import fs from 'node:fs'
const BASE = 'http://localhost:5173/'
const urlOf = p => BASE + '?qa=' + Date.now() + '#' + p
const list = await (await fetch('http://localhost:9222/json/list')).json()
const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl)
let id = 0; const pending = new Map(); const errors = []
ws.addEventListener('message', e => { const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result) }
  else if (m.method === 'Runtime.exceptionThrown' || (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')) errors.push(m) })
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
const send = (method, params = {}) => new Promise((resolve, reject) => { const c = ++id; pending.set(c, { resolve, reject }); ws.send(JSON.stringify({ id: c, method, params })) })
const evl = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.value
const sleep = ms => new Promise(r => setTimeout(r, ms))
const touch = (type, x, y) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] })
const probe = () => evl(`(() => {
  const el = document.querySelector('.page-content');
  const tx = el ? getComputedStyle(el).transform : null;
  const n = tx && tx !== 'none' ? tx.match(/(-?\\d+(?:\\.\\d+)?)/g) : null;
  return { hash: location.hash, hist: history.length, pageTx: n ? Math.round(Number(n[4])) : null,
    target: el ? (el.className || '') : null };
})()`)
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })

for (let round = 1; round <= 3; round++) {
  await send('Page.navigate', { url: urlOf('/pages/shell/shell?tab=home') }); await sleep(3800)
  if (String(await evl('location.hash')).indexOf('login') >= 0) {
    await evl(`(() => { const b = document.querySelector('.login-btn'); if (b) b.click(); return 1 })()`); await sleep(3000)
    await send('Page.navigate', { url: urlOf('/pages/shell/shell?tab=home') }); await sleep(3600)
  }
  const entry = await probe()
  const clicked = await evl(`(() => { const el = document.querySelector('.avatar-mint'); if (!el) return 'MISSING'; el.click(); return 'OK' })()`)
  await sleep(2600)
  const inSub = await probe()
  await touch('touchStart', 150, 430); await sleep(60)
  for (let i = 1; i <= 14; i++) { await touch('touchMove', Math.round(150 + 210 * i / 14), 430); await sleep(18) }
  const mid = await probe()
  await touch('touchEnd', 0, 0)
  await sleep(600); const t600 = await probe()
  await sleep(2200); const done = await probe()
  console.log(`#${round} click=${clicked}`)
  console.log('   入口', JSON.stringify(entry))
  console.log('   进页', JSON.stringify(inSub))
  console.log('   中途', JSON.stringify(mid))
  console.log('   +600ms', JSON.stringify(t600))
  console.log('   +2800ms', JSON.stringify(done))
  if (round === 1) fs.writeFileSync('_qa/back-repro-errors.json', JSON.stringify(errors.slice(0, 4), null, 1))
}
console.log('异常条数', errors.length)
ws.close()
