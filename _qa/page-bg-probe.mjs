// 量一下 Web 产物里浅色「我的」页的分层：.page 底色、极光层 opacity/底色、以及两卡之间的合成像素。
import fs from 'node:fs'
const BASE = 'http://localhost:5173/'
const urlOf = p => BASE + '?qa=' + Date.now() + '#' + p
const list = await (await fetch('http://localhost:9223/json/list')).json()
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
if (String(await evl('location.hash')).indexOf('login') >= 0) {
  await evl(`(() => { const b = document.querySelector('.login-btn'); if (b) b.click(); return 1 })()`); await sleep(3000)
  await send('Page.navigate', { url: urlOf('/pages/settings/settings') }); await sleep(3600)
}
console.log('切浅色', await evl(`(() => { const hit = [...document.querySelectorAll('.seg-item')].find(el => el.innerText.trim() === '浅色'); if (!hit) return 'MISSING'; hit.click(); return 'OK' })()`))
await sleep(1200)
const layers = await evl(`(() => {
  const q = s => document.querySelector(s); const cs = e => e ? getComputedStyle(e) : null;
  const p = q('.page'), a = q('.aurora'), pc = q('.page-content');
  const rect = e => { if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] };
  return {
    pageClass: p ? p.className : 'MISSING', auroraClass: a ? a.className : 'MISSING',
    page: p ? { bg: cs(p).backgroundColor, rect: rect(p), pos: cs(p).position } : null,
    aurora: a ? { bg: cs(a).backgroundColor, opacity: cs(a).opacity, pos: cs(a).position, z: cs(a).zIndex, rect: rect(a) } : null,
    content: pc ? { z: cs(pc).zIndex, pos: cs(pc).position, bg: cs(pc).backgroundColor } : null,
    body: cs(document.body).backgroundColor, html: cs(document.documentElement).backgroundColor,
    uniPage: (() => { const e = document.querySelector('uni-page-body') || document.querySelector('#app'); return e ? getComputedStyle(e).backgroundColor : 'none' })(),
  };
})()`)
console.log(JSON.stringify(layers, null, 1))
const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
fs.writeFileSync('_qa/veil-web-settings.png', Buffer.from(img.data, 'base64'))
ws.close()
