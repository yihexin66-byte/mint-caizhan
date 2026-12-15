// 审核整改「先体验、后登录」回归（Web 端，演示会话 -> 退出成游客 -> 登录页往返）：
// ① 退出登录后回首页游客态继续有数据，不再强制跳登录；
// ② 设置页游客态出现登录引导卡、隐藏退出登录、隐藏云端同步文案；
// ③ 登录页同时有主登录按钮与「先体验一下」次按钮，且被压栈时有返回键；
// ④ 从登录页点「先体验一下」回到首页且数据正常；再点登录按钮可重新登录。
// 用法：先 node _qa/serve.mjs，再起 9222 无头 Edge，然后 node _qa/guest-mode-qa.mjs
import fs from 'node:fs'

const BASE = 'http://localhost:5173/'
const W = 390, H = 844
const urlOf = p => BASE + '?qa=' + Date.now() + '#' + p

const list = await (await fetch('http://localhost:9222/json/list')).json()
const page = list.find(t => t.type === 'page')
if (!page) throw new Error('no page target')
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
const errors = []
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id)
    m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result)
  } else if (m.method === 'Runtime.exceptionThrown' || (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')) {
    errors.push(m)
  }
})
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
const send = (method, params = {}) => new Promise((resolve, reject) => { const c = ++id; pending.set(c, { resolve, reject }); ws.send(JSON.stringify({ id: c, method, params })) })
const evl = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.value
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function shot(name) {
  const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  fs.writeFileSync('_qa/' + name + '.png', Buffer.from(img.data, 'base64'))
}
async function goto(url, wait = 3600) {
  await send('Page.navigate', { url }); await sleep(wait)
}

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })

let fail = 0
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); if (!cond) fail++ }
const hash = () => evl('location.hash')
const isHome = h => h === '#/' || h.indexOf('/pages/shell/shell') >= 0
const textOf = sel => evl(`(() => { const el = document.querySelector('${sel}'); return el ? el.innerText.trim() : null })()`)
const click = sel => evl(`(() => { const el = document.querySelector('${sel}'); if (!el) return 'MISS'; el.click(); return 'OK' })()`)

// 清空存储，冷启动直接落在首页（不是登录页）
await goto(BASE + '?qa=' + Date.now())
await evl('(() => { localStorage.clear(); sessionStorage.clear(); return 1 })()')
await goto(urlOf('/pages/shell/shell'), 4200)

ok('① 冷启动直接进入首页', isHome(await hash()) && !(await evl(`!!document.querySelector('.login-page')`)), 'hash=' + await hash())
const homeText = await textOf('.shell')
ok('① 首页游客可直接浏览到演示数据', homeText != null && /结余|收入|支出/.test(homeText) && !/网络开小差了/.test(homeText), 'len=' + (homeText ? homeText.length : 0))
await shot('guest-1-home')

// 进入设置，退出登录成为游客
await evl(`(() => { const el = document.querySelector('.avatar'); if (el) el.click(); return el ? 'OK' : 'MISS' })()`)
await sleep(2600)
ok('进入设置页（已登录演示态）', (await hash()).indexOf('/pages/settings/settings') >= 0, 'hash=' + await hash())
const logoutPresent = await evl(`!!document.querySelector('.logout-row')`)
ok('已登录时显示退出登录', logoutPresent === true)
await click('.logout-row'); await sleep(600)
await click('.dialog-btn-danger'); await sleep(3600)
ok('① 退出后回到首页而非登录页', isHome(await hash()) && !(await evl(`!!document.querySelector('.login-page')`)), 'hash=' + await hash())
const homeText2 = await textOf('.shell')
ok('① 游客态首页仍有演示数据', homeText2 != null && /结余|收入|支出/.test(homeText2), 'len=' + (homeText2 ? homeText2.length : 0))

// 游客态设置页
await evl(`(() => { const el = document.querySelector('.avatar'); if (el) el.click(); return el ? 'OK' : 'MISS' })()`)
await sleep(2600)
ok('进入设置页（游客态）', (await hash()).indexOf('/pages/settings/settings') >= 0, 'hash=' + await hash())
const guestAudit = await evl(`(() => {
  const foot = document.querySelector('.guest-foot');
  const btn = document.querySelector('.guest-login-btn');
  const logout = document.querySelector('.logout-row');
  const status = document.querySelector('.profile-status');
  const pill = document.querySelector('.member-pill-text');
  return {
    foot: !!foot,
    btn: !!btn,
    btnText: btn ? btn.innerText.trim() : null,
    logout: !!logout,
    status: status ? status.innerText.trim() : null,
    pill: pill ? pill.innerText.trim() : null,
    syncedRow: document.body.innerText.indexOf('云端已同步') >= 0
  };
})()`)
ok('② 游客设置页显示登录引导与登录按钮', guestAudit.foot && guestAudit.btn && guestAudit.btnText && guestAudit.btnText.length > 0, JSON.stringify(guestAudit))
ok('② 游客设置页隐藏退出登录且不冒充已同步', guestAudit.logout === false && guestAudit.syncedRow === false && guestAudit.status === '游客体验模式', JSON.stringify({ logout: guestAudit.logout, synced: guestAudit.syncedRow, status: guestAudit.status, pill: guestAudit.pill }))
await shot('guest-2-settings')

// 点「游客登录」进入登录页
await click('.guest-login-btn'); await sleep(2600)
ok('③ 点击登录引导进入登录页', (await hash()).indexOf('/pages/login/login') >= 0, 'hash=' + await hash())
const loginAudit = await evl(`(() => {
  const main = document.querySelector('.login-btn');
  const browse = document.querySelector('.browse-btn');
  const back = document.querySelector('.back-btn');
  return {
    main: main ? main.innerText.trim() : null,
    browse: browse ? browse.innerText.trim() : null,
    back: !!back,
    browseBg: browse ? getComputedStyle(browse).backgroundColor : null
  };
})()`)
ok('③ 登录页有主登录按钮 + 先体验按钮 + 返回键', !!loginAudit.main && !!loginAudit.browse && loginAudit.back === true, JSON.stringify(loginAudit))
await shot('guest-3-login')

// 返回键回到设置页
await click('.back-btn'); await sleep(1800)
ok('③ 登录页返回键可回到设置页', (await hash()).indexOf('/pages/settings/settings') >= 0, 'hash=' + await hash())

// 再次进入登录页，点「先体验一下」回首页
await click('.guest-login-btn'); await sleep(2400)
await click('.browse-btn'); await sleep(3600)
ok('④ 先体验一下回到首页且不是登录页', isHome(await hash()) && !(await evl(`!!document.querySelector('.login-page')`)), 'hash=' + await hash())
const homeText3 = await textOf('.shell')
ok('④ 先体验后首页仍有演示数据', homeText3 != null && /结余|收入|支出/.test(homeText3), 'len=' + (homeText3 ? homeText3.length : 0))
await shot('guest-4-home-after-browse')

// 重新登录（Web 演示账号）
await evl(`(() => { const el = document.querySelector('.avatar'); if (el) el.click(); return el ? 'OK' : 'MISS' })()`)
await sleep(2400)
await click('.guest-login-btn'); await sleep(2400)
await click('.login-btn'); await sleep(3800)
ok('④ 登录成功回到首页', isHome(await hash()), 'hash=' + await hash())
await evl(`(() => { const el = document.querySelector('.avatar'); if (el) el.click(); return el ? 'OK' : 'MISS' })()`)
await sleep(2400)
const backToLogged = await evl(`(() => ({ logout: !!document.querySelector('.logout-row'), guest: !!document.querySelector('.guest-foot'), status: (document.querySelector('.profile-status') || {}).innerText || '' }))()`)
ok('④ 重新登录后恢复已登录设置页', backToLogged.logout === true && backToLogged.guest === false && backToLogged.status.indexOf('演示模式') >= 0, JSON.stringify(backToLogged))

console.log(`\n合计失败 ${fail} 项；运行时异常 ${errors.length} 条`)
if (errors.length) console.log(JSON.stringify(errors[0]).slice(0, 400))
ws.close()
process.exit(fail ? 1 : 0)
