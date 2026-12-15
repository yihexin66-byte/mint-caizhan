// 老版本升级路径 QA：只写过 mint_theme（没有 mint_theme_mode）的用户，
// 手动选过的深色不能被悄悄重置成「跟随」。
// 同时在设置页核对主题行副标题文案（.pref-sub 页面上有多个，要按主题那一行取）。
// 用法：node _qa/theme-legacy-qa.mjs [cdpPort]
const port = Number(process.argv[2] || 9223)
const BASE = 'http://localhost:5173/'
const urlOf = p => BASE + '?qa=' + Date.now() + '#' + p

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
  return r.result?.value
}
const sleep = ms => new Promise(r => setTimeout(r, ms))

await send('Page.enable')
await send('Runtime.enable')
await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })

const THEME_PROBE = `(() => {
  const rows = [...document.querySelectorAll('.pref-item, .pref-row, .pref')];
  const hit = rows.find(r => r.innerText.indexOf('外观主题') >= 0);
  const sub = hit ? hit.querySelector('.pref-sub') : null;
  const segs = hit ? [...hit.querySelectorAll('.seg-item')].map(el => ({
    label: el.innerText.trim(),
    active: el.className.indexOf('seg-item-active') >= 0
  })) : [];
  return {
    effective: document.querySelector('[class~="theme-light"]') ? 'light' : 'dark',
    mediaDark: matchMedia('(prefers-color-scheme: dark)').matches,
    mode: localStorage.getItem('mint_theme_mode'),
    storedTheme: localStorage.getItem('mint_theme'),
    summary: sub ? sub.innerText.trim() : null,
    rowFound: !!hit,
    segs
  };
})()`

// 系统浅色 —— 只有这样「跟随」和「手动深色」才分得出来
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })

const cases = [
  { name: '老用户手动深色（只有 mint_theme=dark）', seed: { mint_theme: 'dark' }, expect: 'dark' },
  { name: '老用户手动浅色（只有 mint_theme=light）', seed: { mint_theme: 'light' }, expect: 'light' },
  { name: '全新用户（什么都没有）', seed: {}, expect: 'light' },
  { name: '新用户已写 mode=auto', seed: { mint_theme_mode: 'auto', mint_theme: 'light' }, expect: 'light' },
  { name: '新用户已写 mode=dark', seed: { mint_theme_mode: 'dark', mint_theme: 'dark' }, expect: 'dark' },
]

const results = []
for (const c of cases) {
  await send('Page.navigate', { url: BASE + '?seed=' + Date.now() })
  await sleep(1200)
  const seedJs = `(() => { localStorage.clear(); ${Object.entries(c.seed).map(([k, v]) => `localStorage.setItem('${k}', '${v}');`).join(' ')} return 'ok'; })()`
  await evl(seedJs)
  await send('Page.navigate', { url: urlOf('/pages/settings/settings') })
  await sleep(3200)
  const p = await evl(THEME_PROBE)
  const pass = p && p.effective === c.expect
  results.push({ name: c.name, pass, expect: c.expect, got: p && p.effective, mode: p && p.mode, summary: p && p.summary })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${c.name}`)
  console.log('      ', JSON.stringify(p))
}

console.log('\n=== 汇总（系统外观=浅色）===')
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name} → ${r.got}（期望 ${r.expect}，mode=${r.mode}，副标题="${r.summary}"）`)
process.exit(results.some(r => !r.pass) ? 1 : 0)
