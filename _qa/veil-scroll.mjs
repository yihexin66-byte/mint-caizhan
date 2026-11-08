// 滚到「我的」页底部拍退出登录行，并取样它和行图标的合成像素（浅色）。
import fs from 'node:fs'
const BASE = 'http://localhost:5173/'
const urlOf = p => BASE + '?qa=' + Date.now() + '#' + p
const theme = process.argv[2] || '浅色'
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
console.log('切' + theme, await evl(`(() => { const h = [...document.querySelectorAll('.seg-item')].find(e => e.innerText.trim() === '${theme}'); if (!h) return 'MISSING'; h.click(); return 'OK' })()`))
await sleep(1000)
const geo = await evl(`(() => {
  const scrollers = [document.scrollingElement, document.documentElement, document.body, document.querySelector('uni-page-body'), document.querySelector('.page'), document.querySelector('.page-content')];
  scrollers.forEach(e => { if (e) { try { e.scrollTop = 99999 } catch (_) {} } });
  window.scrollTo(0, 99999);
  const q = s => document.querySelector(s);
  const r = el => { if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] };
  return { scrollY: Math.round(window.scrollY), docScroll: Math.round(document.documentElement.scrollTop), bodyScroll: Math.round(document.body.scrollTop),
    uniScroll: Math.round((document.querySelector('uni-page-body') || { scrollTop: 0 }).scrollTop),
    logout: r(q('.logout-row')), icon: r(q('.pref-icon')), pageBg: getComputedStyle(q('.page')).backgroundColor,
    logoutBg: getComputedStyle(q('.logout-row')).backgroundColor };
})()`)
console.log(JSON.stringify(geo))
const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
const out = `_qa/veil-bottom-${theme === '浅色' ? 'light' : 'dark'}.png`
fs.writeFileSync(out, Buffer.from(img.data, 'base64'))
console.log('已存', out)
ws.close()
