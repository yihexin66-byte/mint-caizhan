// 方形头像复核：无照片（字母）与有照片两种状态下，头像块与其内图片的圆角、裁切与实拍。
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
async function shot(name, clip) {
  const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, ...(clip ? { clip: { x: clip[0], y: clip[1], width: clip[2], height: clip[3], scale: 2 } } : {}) })
  fs.writeFileSync(`_qa/sq-${name}.png`, Buffer.from(img.data, 'base64'))
}
// 头像几何 + 圆角 + 左上角命中测试（角被裁掉时 elementFromPoint 不应命中 .avatar-image）
const probe = () => evl(`(() => {
  const a = document.querySelector('.avatar'); const b = a.getBoundingClientRect();
  const hit = document.elementFromPoint(b.left + 1.5, b.top + 1.5);
  return { box: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)],
    avatarRadius: getComputedStyle(a).borderRadius, overflow: getComputedStyle(a).overflow,
    imgRadius: (() => { const i = a.querySelector('.avatar-image'); return i ? getComputedStyle(i).borderRadius : 'no-img' })(),
    cornerHit: hit ? (hit.className && hit.className.toString ? hit.className.toString().slice(0, 40) : hit.tagName) : 'none',
    label: (() => { const l = document.querySelector('.avatar-entry-label'); return l ? l.innerText.trim() : 'MISSING' })() };
})()`)
// 往真实 DOM 里塞一张 76×76 的高对比照片（四角纯红），四角是否变红即可判断裁切
const inject = () => evl(`(() => {
  const c = document.createElement('canvas'); c.width = 76; c.height = 76; const g = c.getContext('2d');
  g.fillStyle = '#E01B1B'; g.fillRect(0, 0, 76, 76);
  g.fillStyle = '#FFFFFF'; g.fillRect(18, 18, 40, 40);
  const a = document.querySelector('.avatar');
  const img = document.createElement('img'); img.className = 'avatar-image'; img.src = c.toDataURL('image/png');
  // uni-app x web 的样式带 [data-v-*] 作用域，手工插入的节点要继承同级节点的 scope 属性才吃得到规则
  const src = a.querySelector('.avatar-letter') || a;
  [...src.attributes].forEach(at => { if (at.name.indexOf('data-v-') === 0) img.setAttribute(at.name, at.value) });
  const letter = a.querySelector('.avatar-letter'); if (letter) letter.style.display = 'none';
  a.appendChild(img);
  return new Promise(r => { img.onload = () => setTimeout(() => r('LOADED w=' + Math.round(img.getBoundingClientRect().width) + ' r=' + getComputedStyle(img).borderRadius), 250); img.onerror = () => r('ERROR') });
})()`)
const remove = () => evl(`(() => { const a = document.querySelector('.avatar');
  a.querySelectorAll('.avatar-image').forEach(n => n.remove());
  const l = a.querySelector('.avatar-letter'); if (l) l.style.display = ''; return 1 })()`)
async function setTheme(label) {
  await send('Page.navigate', { url: urlOf('/pages/settings/settings') }); await sleep(3600)
  if (String(await evl('location.hash')).indexOf('login') >= 0) {
    await evl(`(() => { const b = document.querySelector('.login-btn'); if (b) b.click(); return 1 })()`); await sleep(3000)
    await send('Page.navigate', { url: urlOf('/pages/settings/settings') }); await sleep(3600)
  }
  const r = await evl(`(() => { const hit = [...document.querySelectorAll('.seg-item')].find(el => el.innerText.trim() === '${label}'); if (!hit) return 'MISSING'; hit.click(); return 'OK' })()`)
  await sleep(1000); console.log(`[theme=${label}] click=${r}`)
}
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })
for (const theme of ['深色', '浅色']) {
  const tag = theme === '深色' ? 'dark' : 'light'
  await setTheme(theme)
  await send('Page.navigate', { url: urlOf('/pages/shell/shell') }); await sleep(3800)
  const p = await probe(); console.log(theme, '字母', JSON.stringify(p))
  await shot(`1-${tag}-letter`, [p.box[0] - 46, p.box[1] - 6, 110, 62])
  console.log(theme, '照片', await inject())
  const q = await probe(); console.log(theme, '照片态', JSON.stringify(q))
  await shot(`2-${tag}-photo`, [q.box[0] - 4, q.box[1] - 4, 46, 46])
  await shot(`3-${tag}-photo-header`, [q.box[0] - 46, q.box[1] - 6, 110, 62])
  await remove()
}
await setTheme('深色')
console.log('异常', errors.length)
ws.close()
