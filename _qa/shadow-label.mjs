// 补测：浅色下「我的」标签的实际可读性（颜色是否被派生成墨色）+ 头部实拍。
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
async function shot(name, clip) { const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, ...(clip ? { clip: { x: clip[0], y: clip[1], width: clip[2], height: clip[3], scale: 2 } } : {}) }); fs.writeFileSync(`_qa/shadow-sq-${name}.png`, Buffer.from(img.data, 'base64')) }
const probe = () => evl(`(() => {
  const el = document.querySelector('.avatar-entry-label');
  const b = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const page = getComputedStyle(document.querySelector('.tab-view') || document.body).backgroundColor;
  return { text: el.innerText.trim(), color: cs.color, fontSize: cs.fontSize, rect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)], pageBg: page,
    avatarRadius: getComputedStyle(document.querySelector('.avatar')).borderRadius,
    bellRadius: getComputedStyle(document.querySelector('.icon-btn')).borderRadius,
    light: !!document.querySelector('[class~="theme-light"]') };
})()`)
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })
async function setTheme(label) {
  await send('Page.navigate', { url: urlOf('/pages/settings/settings') }); await sleep(3600)
  if (String(await evl('location.hash')).indexOf('login') >= 0) {
    await evl(`(() => { const b = document.querySelector('.login-btn'); if (b) b.click(); return 1 })()`); await sleep(3000)
    await send('Page.navigate', { url: urlOf('/pages/settings/settings') }); await sleep(3600)
  }
  const r = await evl(`(() => { const hit = [...document.querySelectorAll('.seg-item')].find(el => el.innerText.trim() === '${label}'); if (!hit) return 'MISSING'; hit.click(); return 'OK' })()`)
  await sleep(1000); console.log(`[theme=${label}] click=${r}`)
}
for (const theme of ['深色', '浅色']) {
  await setTheme(theme)
  await send('Page.navigate', { url: urlOf('/pages/shell/shell') }); await sleep(3800)
  const p = await probe()
  console.log(theme, JSON.stringify(p))
  await shot(theme === '深色' ? '8-dark-header-crop' : '9-light-header-crop', [250, 40, 140, 70])
  await shot(theme === '深色' ? '10-dark-home' : '11-light-home')
}
await setTheme('深色')
console.log('异常', errors.length)
ws.close()
