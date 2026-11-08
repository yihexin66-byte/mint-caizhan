// 主题 QA：分别在深色/浅色下逐页截图，并检查关键配色是否真的生效。
// 用法：node _qa/theme-qa.mjs            全部页面两种主题
//       node _qa/theme-qa.mjs light      只跑浅色
import fs from 'node:fs'

const only = process.argv[2] || ''
const themes = only ? [only] : ['dark', 'light']
let currentTheme = 'dark'
const BASE = 'http://localhost:5173/'
// Edge 会缓存 index.html，进而引用上一轮发行的 assets 哈希；时间戳查询参数强制拿最新包。
// 查询参数必须放在 hash 之前（uni-app x Web 是 hash 路由）。
const urlOf = path => BASE + '?qa=' + Date.now() + '#' + path
const shots = [
  ['home', '/pages/shell/shell'],
  ['records', '/pages/shell/shell?tab=records'],
  ['stats', '/pages/shell/shell?tab=stats'],
  ['budgets', '/pages/shell/shell?tab=budgets'],
  ['settings', '/pages/settings/settings'],
  ['debts', '/pages/debts/debts'],
  ['rates', '/pages/rates/rates'],
  ['record-edit', '/pages/record-edit/record-edit'],
  ['debt-edit', '/pages/debt-edit/debt-edit'],
  ['login', '/pages/login/login'],
]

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
const evl = async expression => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  return r.result?.value
}
const sleep = ms => new Promise(r => setTimeout(r, ms))

await send('Page.enable')
await send('Runtime.enable')
await send('Network.enable')
// 每次发行都会换 assets 哈希，Edge 的会话缓存会继续喂旧包，必须关掉缓存。
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })

// 在「我的」页里点分段控件切主题（走真实交互，顺带验证切换本身）
async function setTheme(name) {
  await send('Page.navigate', { url: urlOf('/pages/settings/settings') })
  await sleep(3200)
  const label = name === 'light' ? '浅色' : '深色'
  const clicked = await evl(`(() => {
    const items = [...document.querySelectorAll('.seg-item')];
    const hit = items.find(el => el.innerText.trim() === '${label}');
    if (!hit) return 'MISSING';
    hit.click();
    return 'OK';
  })()`)
  await sleep(700)
  const state = await evl(`(() => ({
    stored: localStorage.getItem('mint_theme'),
    segItems: [...document.querySelectorAll('.seg-item')].map(el => el.innerText.trim()),
    rootClass: (document.querySelector('[class~="theme-light"]') || document.querySelector('.page') || document.body).className
  }))()`)
  console.log(`[theme=${name}] click=${clicked}`, JSON.stringify(state))
  return clicked === 'OK'
}

async function shot(key, path) {
  await send('Page.navigate', { url: urlOf(path) })
  await sleep(3600)
  const probe = await evl(`(() => {
    const q = s => document.querySelector(s);
    const bg = el => el ? getComputedStyle(el).backgroundColor : null;
    const txt = el => el ? el.innerText.replace(/\\s+/g, ' ').slice(0, 60) : null;
    const light = !!q('[class~="theme-light"]');
    const lum = c => { const m = c.match(/\\d+/g); if (!m) return null; return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; };
    // 可疑文字：浅色主题下仍然发白的字，或深色主题下仍然发黑的字 —— 说明有漏网的覆盖。
    const suspects = [];
    for (const el of [...document.querySelectorAll('uni-text, .card text, .section-title, .pref-title, .pref-sub')]) {
      if (!el.innerText || !el.innerText.trim()) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const l = lum(getComputedStyle(el).color);
      if (l == null) continue;
      if (light && l > 0.82) suspects.push(el.className + '|' + Math.round(l * 100) + '|' + el.innerText.trim().slice(0, 12));
      if (!light && l < 0.22) suspects.push(el.className + '|' + Math.round(l * 100) + '|' + el.innerText.trim().slice(0, 12));
    }
    const icons = (document.body.innerHTML.match(/static\\/icons\\/[A-Za-z0-9_-]+\\.png/g) || []);
    const count = s => icons.filter(s2 => s2.indexOf(s) >= 0).length;
    return {
      root: light ? 'light' : 'dark',
      rootClass: (q('[class~="theme-light"]') || q('.page') || q('.shell') || document.body).className,
      pageBg: bg(q('.page')) || bg(q('.shell')) || bg(document.body),
      auroraBg: bg(q('.aurora')),
      cardBg: bg(q('.card')),
      cardColor: (() => { const el = q('.section-title'); return el ? getComputedStyle(el).color : null; })(),
      iconTotal: icons.length,
      inkIcons: count('-ink'),
      lightIcons: count('-light'),
      broken: count('-ink-ink'),
      suspiciousText: suspects.slice(0, 8),
      suspiciousCount: suspects.length,
      text: txt(q('.page-title') || q('.greeting') || q('.section-title'))
    };
  })()`)
  const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  const file = `_qa/theme-${currentTheme}-${key}.png`
  fs.writeFileSync(file, Buffer.from(img.data, 'base64'))
  console.log(`[shot] ${file}`, JSON.stringify(probe))
}

for (const theme of themes) {
  currentTheme = theme
  const ok = await setTheme(theme)
  if (!ok) console.log('!! 主题切换控件未找到')
  for (const [key, path] of shots) await shot(key, path)
}
if (errors.length) {
  console.log('--- console errors ---')
  for (const e of errors.slice(0, 6)) console.log(JSON.stringify(e.params).slice(0, 600))
} else {
  console.log('无运行时异常')
}
ws.close()
process.exit(0)
