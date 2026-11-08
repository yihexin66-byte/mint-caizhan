// 浅色主题下的滑动中途帧：确认预览层、压暗、右滑返回露出的极光带在浅色纸上同样可读、不裂。
import fs from 'node:fs'

const BASE = 'http://localhost:5173/'
const urlOf = p => BASE + '?qa=' + Date.now() + '#' + p
const list = await (await fetch('http://localhost:9222/json/list')).json()
const page = list.find(t => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
const errors = []
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result) }
  else if (m.method === 'Runtime.exceptionThrown' || (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')) errors.push(m)
})
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
const send = (method, params = {}) => new Promise((resolve, reject) => { const c = ++id; pending.set(c, { resolve, reject }); ws.send(JSON.stringify({ id: c, method, params })) })
const evl = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.value
const sleep = ms => new Promise(r => setTimeout(r, ms))
const touch = (type, x, y) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] })
let cur = { x: 0, y: 0 }
const press = async (x, y) => { cur = { x, y }; await touch('touchStart', x, y); await sleep(50) }
async function glide(x, y, steps = 12, gap = 18) { for (let i = 1; i <= steps; i++) { await touch('touchMove', Math.round(cur.x + (x - cur.x) * i / steps), Math.round(cur.y + (y - cur.y) * i / steps)); await sleep(gap) } cur = { x, y } }
const lift = async () => { await touch('touchEnd', 0, 0); await sleep(30) }
async function shot(name) { const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true }); fs.writeFileSync(`_qa/swipe-${name}.png`, Buffer.from(img.data, 'base64')) }
const state = () => evl(`(() => {
  const q = s => document.querySelector(s);
  const tx = el => { if (!el) return null; const m = getComputedStyle(el).transform; if (!m || m === 'none') return null; const n = m.match(/(-?\\d+(?:\\.\\d+)?)/g); return n ? Math.round(Number(n[4])) : null; };
  const light = !!q('[class~="theme-light"]');
  const ghost = q('.swipe-ghost');
  return { light, hash: location.hash, trackTx: tx(q('.shell-track')), ghostTx: tx(ghost), ghostChars: ghost ? ghost.innerText.replace(/\\s+/g, '').length : 0, pageTx: tx(q('.page-content')), bodyBg: getComputedStyle(document.body).backgroundColor };
})()`)

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })

async function setTheme(label) {
  await send('Page.navigate', { url: urlOf('/pages/settings/settings') })
  await sleep(3800)
  if (String(await evl('location.hash')).indexOf('login') >= 0) {
    await evl(`(() => { const b = document.querySelector('.login-btn'); if (b) b.click(); return 1 })()`)
    await sleep(3200)
    await send('Page.navigate', { url: urlOf('/pages/settings/settings') })
    await sleep(3600)
  }
  const clicked = await evl(`(() => { const hit = [...document.querySelectorAll('.seg-item')].find(el => el.innerText.trim() === '${label}'); if (!hit) return 'MISSING'; hit.click(); return 'OK' })()`)
  await sleep(800)
  console.log(`[theme=${label}] click=${clicked}`, JSON.stringify(await state()))
}

await setTheme('浅色')
await send('Page.navigate', { url: urlOf('/pages/shell/shell') })
await sleep(3800)
await press(300, 420); await glide(140, 420)
console.log('浅色中途', JSON.stringify(await state()))
await shot('8-light-mid-left')
await glide(60, 420); await lift(); await sleep(1200)
console.log('浅色落位', JSON.stringify(await state()))
await shot('9-light-after')

// 浅色下的右滑（上一个 Tab）：预览层从左侧进场
await press(150, 430); await glide(330, 430)
console.log('浅色右滑中途', JSON.stringify(await state()))
await shot('10-light-mid-right')
await lift(); await sleep(1000)

// 橡皮筋在浅色下也只是一条窄带
await press(150, 420); await glide(360, 420); await shot('11-light-edge')
console.log('浅色橡皮筋', JSON.stringify(await state()))
await lift(); await sleep(600)

await setTheme('深色')
console.log(errors.length ? `运行时异常 ${errors.length} 条` : '无运行时异常')
ws.close()
process.exit(0)
