// 卡片投影 + 首页「我的」入口 QA：
// ① 逐页扫描，凡属于卡片面的类（.card/.hero/.hero-card/.amount-card/…）都不得再有非 inset 的外层投影；
// ② 首页右上角头像下方必须有「我的」，且与铃铛顶端对齐、文字居中、不超出顶栏；
// ③ 点这行文字要能进「我的」，深浅两态各出一张实拍。
// 用法：先起 _qa/serve.mjs 与 9222 无头 Edge，再 node _qa/shadow-qa.mjs
import fs from 'node:fs'

const BASE = 'http://localhost:5173/'
const urlOf = p => BASE + '?qa=' + Date.now() + '#' + p
const W = 390, H = 844

const list = await (await fetch('http://localhost:9222/json/list')).json()
const page = list.find(t => t.type === 'page')
if (!page) throw new Error('no page target')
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
async function shot(name, clip) {
  const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, ...(clip ? { clip: { x: clip[0], y: clip[1], width: clip[2], height: clip[3], scale: 2 } } : {}) })
  fs.writeFileSync(`_qa/shadow-${name}.png`, Buffer.from(img.data, 'base64'))
}
async function goto(url) {
  await send('Page.navigate', { url }); await sleep(3600)
  // Web 端首次进页面会先落登录页，点一次「微信一键登录」再回目标页
  if (String(await evl('location.hash')).indexOf('login') >= 0 && url.indexOf('login') < 0) {
    await evl(`(() => { const b = document.querySelector('.login-btn'); if (b) b.click(); return 1 })()`)
    await sleep(3000)
    await send('Page.navigate', { url }); await sleep(3600)
  }
}

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })

// 卡片面：这些类只允许留 inset 描边和顶部高光，外面不能再有投影
const CARD_TOKENS = ['card', 'card-dark', 'hero', 'hero-card', 'hero-tile', 'amount-card', 'rate-hero',
  'debt-card', 'onboarding-card', 'budget-cta', 'insight-card', 'empty-state', 'preview-card', 'feature']

const audit = () => evl(`(() => {
  const split = v => { const out = []; let buf = '', d = 0;
    for (const ch of v) { if (ch === '(') d++; else if (ch === ')') d--;
      if (ch === ',' && d === 0) { out.push(buf.trim()); buf = '' } else buf += ch }
    out.push(buf.trim()); return out.filter(Boolean) };
  const cards = new Set(${JSON.stringify(CARD_TOKENS)});
  const offenders = [];
  const kept = [];
  let seen = 0;
  for (const el of document.querySelectorAll('*')) {
    const cls = typeof el.className === 'string' ? el.className : '';
    const toks = cls.split(/\\s+/).filter(Boolean);
    const bs = getComputedStyle(el).boxShadow;
    if (bs && bs !== 'none' && split(bs).some(l => l.indexOf('inset') < 0)) {
      kept.push(toks.join('.'));
    }
    if (!toks.some(t => cards.has(t))) continue;
    seen++;
    if (!bs || bs === 'none') continue;
    // 浏览器把 inset 序列化在层的末尾（"rgba(...) 0px 1px 0px inset"），只能整层里找关键字
    const outer = split(bs).filter(l => l.indexOf('inset') < 0);
    if (outer.length) offenders.push({ cls: toks.filter(t => cards.has(t)).join('.'), outer: outer.join(' | ') });
  }
  return { seen, offenders, kept: [...new Set(kept)].slice(0, 12) };
})()`)

const header = () => evl(`(() => {
  const box = s => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect();
    return { y: Math.round(b.y), bottom: Math.round(b.bottom), h: Math.round(b.height), cx: Math.round(b.x + b.width / 2) } };
  const lb = document.querySelector('.avatar-entry-label');
  return { bell: box('.icon-btn'), avatar: box('.avatar'), label: box('.avatar-entry-label'),
    topbar: box('.topbar'), text: lb ? lb.innerText.trim() : null,
    light: !!document.querySelector('[class~="theme-light"]') };
})()`)

let fail = 0
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); if (!cond) fail++ }

async function auditPage(label, url) {
  await goto(url)
  const a = await audit()
  ok(`${label} 卡片无外层投影（扫到 ${a.seen} 个卡片面）`, a.seen > 0 && a.offenders.length === 0,
    a.offenders.length ? JSON.stringify(a.offenders).slice(0, 220) : '')
  console.log('     仍带外层投影：', (a.kept || []).join(', '))
  return a
}

// —— 深色：逐页审 ——
await goto(urlOf('/pages/shell/shell'))
const darkHome = await auditPage('深色·首页', urlOf('/pages/shell/shell'))
// 反向对照：只该摘掉卡片的外投影，按钮/Tab 栏的薄荷光晕必须还在
ok('控件光晕未被误删', /quick-add|tabbar|(^|,)btn/.test((darkHome.kept || []).join(',')), (darkHome.kept || []).join(', '))
await auditPage('深色·统计', urlOf('/pages/shell/shell?tab=stats'))
await auditPage('深色·预算', urlOf('/pages/shell/shell?tab=budgets'))
await auditPage('深色·应收应付', urlOf('/pages/debts/debts'))
await auditPage('深色·汇率', urlOf('/pages/rates/rates'))
await auditPage('深色·记一笔', urlOf('/pages/record-edit/record-edit'))
await auditPage('深色·登录', urlOf('/pages/login/login'))

// —— 首页头像入口（深色）——
await goto(urlOf('/pages/shell/shell'))
let hd = await header()
console.log('深色首页头部', JSON.stringify(hd))
ok('深色·头像下有「我的」', hd.text === '我的', 'text=' + hd.text)
ok('深色·头像与铃铛顶端对齐', hd.avatar && hd.bell && Math.abs(hd.avatar.y - hd.bell.y) <= 2, `avatar.y=${hd.avatar?.y} bell.y=${hd.bell?.y}`)
ok('深色·文字贴着头像（间距 0–4px）', hd.label && hd.avatar && hd.label.y - hd.avatar.bottom >= 0 && hd.label.y - hd.avatar.bottom <= 4, `gap=${hd.label ? hd.label.y - hd.avatar.bottom : 'null'}`)
ok('深色·文字与头像同轴', hd.label && hd.avatar && Math.abs(hd.label.cx - hd.avatar.cx) <= 2, `cx ${hd.label?.cx} vs ${hd.avatar?.cx}`)
ok('深色·文字不出顶栏', hd.label && hd.topbar && hd.label.bottom <= hd.topbar.bottom + 1, `label.bottom=${hd.label?.bottom} topbar.bottom=${hd.topbar?.bottom}`)
await shot('1-dark-home')
await shot('2-dark-header', [230, 40, 160, 90])

// 点文字 → 进「我的」
await goto(urlOf('/pages/shell/shell'))
const clicked = await evl(`(() => { const el = document.querySelector('.avatar-entry-label'); if (!el) return 'MISSING'; el.click(); return 'OK' })()`)
await sleep(2600)
const after = String(await evl('location.hash'))
ok('点「我的」进入设置页', clicked === 'OK' && after.indexOf('/pages/settings/settings') >= 0, `click=${clicked} hash=${after}`)

// —— 切到浅色，再走一遍 ——
async function setTheme(label) {
  await goto(urlOf('/pages/settings/settings'))
  const r = await evl(`(() => { const hit = [...document.querySelectorAll('.seg-item')].find(el => el.innerText.trim() === '${label}'); if (!hit) return 'MISSING'; hit.click(); return 'OK' })()`)
  await sleep(1200)
  console.log(`[theme=${label}] click=${r}`)
}
await setTheme('浅色')
await auditPage('浅色·首页', urlOf('/pages/shell/shell'))
await auditPage('浅色·统计', urlOf('/pages/shell/shell?tab=stats'))
await auditPage('浅色·预算', urlOf('/pages/shell/shell?tab=budgets'))
await auditPage('浅色·应收应付', urlOf('/pages/debts/debts'))
await auditPage('浅色·汇率', urlOf('/pages/rates/rates'))
await auditPage('浅色·记一笔', urlOf('/pages/record-edit/record-edit'))
await auditPage('浅色·登录', urlOf('/pages/login/login'))

await goto(urlOf('/pages/shell/shell'))
hd = await header()
console.log('浅色首页头部', JSON.stringify(hd))
ok('浅色·头像下有「我的」', hd.text === '我的' && hd.light, `text=${hd.text} light=${hd.light}`)
ok('浅色·头像与铃铛顶端对齐', hd.avatar && hd.bell && Math.abs(hd.avatar.y - hd.bell.y) <= 2, `avatar.y=${hd.avatar?.y} bell.y=${hd.bell?.y}`)
ok('浅色·文字不出顶栏', hd.label && hd.topbar && hd.label.bottom <= hd.topbar.bottom + 1, `label.bottom=${hd.label?.bottom} topbar.bottom=${hd.topbar?.bottom}`)
await shot('3-light-home')
await shot('4-light-header', [230, 40, 160, 90])
await goto(urlOf('/pages/shell/shell?tab=stats')); await shot('5-light-stats')
await goto(urlOf('/pages/shell/shell?tab=budgets')); await shot('6-light-budgets')
await goto(urlOf('/pages/debts/debts')); await shot('7-light-debts')

await setTheme('深色')
console.log(`\n合计失败 ${fail} 项；运行时异常 ${errors.length} 条`)
if (errors.length) console.log(JSON.stringify(errors[0]).slice(0, 300))
ws.close()
process.exit(fail ? 1 : 0)
