// 浅色「我的」页底部实拍：整页截图 + 退出登录行的合成像素（证明纸底修好后它不再发暗）。
import fs from 'node:fs'
const BASE = 'http://localhost:5173/'
const urlOf = p => BASE + '?qa=' + Date.now() + '#' + p
const list = await (await fetch('http://localhost:9222/json/list')).json()
const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl)
let id = 0; const pending = new Map()
ws.addEventListener('message', e => { const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result) } })
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
const send = (method, params = {}) => new Promise((resolve, reject) => { const c = ++id; pending.set(c, { resolve, reject }); ws.send(JSON.stringify({ id: c, method, params })) })
const evl = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.value
const sleep = ms => new Promise(r => setTimeout(r, ms))
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Page.navigate', { url: urlOf('/pages/settings/settings') }); await sleep(3600)
console.log('切浅色', await evl(`(() => { const h = [...document.querySelectorAll('.seg-item')].find(e => e.innerText.trim() === '浅色'); if (!h) return 'MISSING'; h.click(); return 'OK' })()`))
await sleep(1200)
const geo = await evl(`(() => {
  const q = s => document.querySelector(s);
  const r = el => { const b = el.getBoundingClientRect(); return [Math.round(b.x + scrollX), Math.round(b.y + scrollY), Math.round(b.width), Math.round(b.height)] };
  const out = {};
  for (const k of ['.logout-row', '.pref-icon', '.pref-row', '.switch-track', '.seg-group']) { const e = q(k); if (e) out[k] = { rect: r(e), bg: getComputedStyle(e).backgroundColor } }
  out.pageH = Math.round(document.querySelector('.page').getBoundingClientRect().height)
  out.pageBg = getComputedStyle(q('.page')).backgroundColor
  out.logoutText = (() => { const e = q('.logout-text'); return e ? { color: getComputedStyle(e).color, text: e.innerText.trim() } : null })()
  return out
})()`)
console.log(JSON.stringify(geo, null, 1))
const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: false, captureBeyondViewport: true,
  clip: { x: 0, y: 0, width: 390, height: geo.pageH, scale: 2 } })
const png = Buffer.from(img.data, 'base64')
fs.writeFileSync('_qa/veil-light-settings-full.png', png)
// 用 canvas 取退出登录行中心的合成色
const b64 = png.toString('base64')
console.log('退出登录行中心像素', await evl(`(async () => {
  const im = new Image(); im.src = 'data:image/png;base64,${b64}'; await new Promise(r => im.onload = r);
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  const g = c.getContext('2d'); g.drawImage(im, 0, 0);
  const at = (x, y) => { const d = g.getImageData(Math.round(x * 2), Math.round(y * 2), 1, 1).data; return [d[0], d[1], d[2]] };
  const rect = ${JSON.stringify(geo['.logout-row'] ? geo['.logout-row'].rect : [0, 0, 0, 0])};
  return { center: at(rect[0] + rect[2] / 2, rect[1] + rect[3] / 2), leftPad: at(rect[0] + 8, rect[1] + rect[3] / 2),
           pageGap: at(195, rect[1] - 24) };
})()`))
ws.close()
