// 审核整改「先浏览、写入再一键登录」回归（Web 端，演示会话 -> 退出成游客 -> 空账本 -> 写操作弹登录）：
// ① 退出登录后首页为空账本（无任何演示/他人数据），各 Tab 不再强制跳登录；
// ② 游客点首页「记一笔」/ 预算页「添加预算」弹出「微信一键登录」说明，取消后停留原页；
// ③ 设置页游客态显示登录引导卡、隐藏退出登录、不冒充云端已同步；
// ④ 登录页同时有主登录按钮与「先体验一下」次按钮，且被压栈时有返回键；
// ⑤ 弹窗确认微信一键登录后完成注册登录并继续原操作（进入记账页），数据回到个人账号账本。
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
async function goto(url, wait = 3800) {
  await send('Page.navigate', { url }); await sleep(wait)
}
// 在 SPA 内切换底部 Tab，不触发整页刷新（Web 端冷启动会自动进入演示会话，只有 SPA 跳转才能保持游客态）
async function clickTab(label, wait = 2600) {
  await evl(`(() => { const hit = [...document.querySelectorAll('.tab-item')].find(el => el.innerText.indexOf('${label}') >= 0); if (hit) hit.click(); return !!hit })()`)
  await sleep(wait)
}

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })

let fail = 0
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); if (!cond) fail++ }
const hash = () => evl('location.hash')
const isHome = h => h === '#/' || h.indexOf('/pages/shell/shell') >= 0
const click = sel => evl(`(() => { const el = document.querySelector('${sel}'); if (!el) return 'MISS'; el.click(); return 'OK' })()`)
const modalInfo = () => evl(`(() => {
  const mask = document.querySelector('.uni-modal-mask');
  const title = document.querySelector('.uni-modal-dialog__title');
  const msg = document.querySelector('.uni-modal-dialog__message');
  const confirm = document.querySelector('.uni-modal-dialog__action--confirm');
  const cancel = document.querySelector('.uni-modal-dialog__action--cancel');
  if (!mask || !title || !confirm) return null;
  return {
    title: title.innerText.trim(),
    msg: msg ? msg.innerText.trim() : '',
    confirm: confirm.innerText.trim(),
    cancel: cancel ? cancel.innerText.trim() : ''
  };
})()`)

// 清空存储，冷启动直接落在首页（不是登录页）
await goto(BASE + '?qa=' + Date.now())
await evl('(() => { localStorage.clear(); sessionStorage.clear(); return 1 })()')
await goto(urlOf('/pages/shell/shell'), 4400)
ok('① 冷启动直接进入首页而非登录页', isHome(await hash()) && !(await evl(`!!document.querySelector('.login-page')`)), 'hash=' + await hash())

// 进入设置退出登录，得到游客态
await click('.avatar'); await sleep(2600)
ok('进入设置页（已登录演示态）', (await hash()).indexOf('/pages/settings/settings') >= 0 && (await evl(`!!document.querySelector('.logout-row')`)) === true, 'hash=' + await hash())
await click('.logout-row'); await sleep(600)
await click('.dialog-btn-danger'); await sleep(3800)
ok('① 退出后回到首页而非登录页', isHome(await hash()) && !(await evl(`!!document.querySelector('.login-page')`)), 'hash=' + await hash())

// 游客首页必须是空账本
const guestHome = await evl(`(() => ({
  text: document.body.innerText,
  heroAmount: (document.querySelector('.hero-amount') || {}).innerText || '',
  onboarding: !!document.querySelector('.onboarding-card'),
  rows: document.querySelectorAll('.tx-row').length
}))()`)
ok('① 游客首页为空账本（不展示任何演示/他人数据）',
  guestHome.onboarding === true && guestHome.rows === 0 && /0 笔记录/.test(guestHome.text) && guestHome.heroAmount.indexOf('0') >= 0 && guestHome.text.indexOf('Mint 用户') >= 0,
  JSON.stringify({ onboarding: guestHome.onboarding, rows: guestHome.rows, heroAmount: guestHome.heroAmount }))
await shot('guest2-1-home-empty')

// 游客点「记一笔」→ 弹出微信一键登录说明
await click('.hero-cta'); await sleep(800)
const m1 = await modalInfo()
ok('② 游客点记一笔弹出微信一键登录说明', m1 != null && m1.title === '微信一键登录' && m1.confirm === '微信一键登录' && m1.msg.indexOf('个人账号') >= 0, JSON.stringify(m1))
await shot('guest2-2-login-modal')
await click('.uni-modal-dialog__action--cancel'); await sleep(700)
ok('② 取消登录后仍停留在首页且无弹窗', isHome(await hash()) && (await modalInfo()) === null, 'hash=' + await hash())

// 游客预算 Tab 也是空态，点添加预算同样弹登录说明
await clickTab('预算', 2400)
const budgetGuest = await evl(`(() => ({
  text: document.body.innerText,
  add: !!document.querySelector('.add-budget'),
  card: !!document.querySelector('.budget-card'),
  cards: document.querySelectorAll('.budget-card').length
}))()`)
ok('① 游客预算页为空态', (budgetGuest.add || budgetGuest.text.indexOf('添加预算') >= 0) && budgetGuest.cards === 0 && budgetGuest.text.indexOf('还没有预算') >= 0, JSON.stringify({ add: budgetGuest.add, card: budgetGuest.card, cards: budgetGuest.cards, text: budgetGuest.text.slice(0, 160) }))
await click('.quick-add'); await sleep(800)
const m2 = await modalInfo()
ok('② 游客点添加预算同样弹出微信一键登录', m2 != null && m2.title === '微信一键登录', JSON.stringify(m2))
await click('.uni-modal-dialog__action--cancel'); await sleep(500)

// 游客设置页
await clickTab('首页')
await click('.avatar'); await sleep(2600)
const guestAudit = await evl(`(() => {
  const foot = document.querySelector('.guest-foot');
  const btn = document.querySelector('.guest-login-btn');
  const logout = document.querySelector('.logout-row');
  const status = document.querySelector('.profile-status');
  const pill = document.querySelector('.member-pill-text');
  const text = document.body.innerText;
  return {
    foot: !!foot,
    btn: !!btn,
    btnText: btn ? btn.innerText.trim() : null,
    logout: !!logout,
    status: status ? status.innerText.trim() : null,
    pill: pill ? pill.innerText.trim() : null,
    syncedRow: text.indexOf('云端已同步') >= 0,
    emptyHint: text.indexOf('账本不会保存') >= 0
  };
})()`)
ok('③ 游客设置页显示登录引导与登录按钮', guestAudit.foot && guestAudit.btn && guestAudit.btnText && guestAudit.btnText.length > 0, JSON.stringify(guestAudit))
ok('③ 游客设置页隐藏退出登录、不冒充已同步且标注未保存', guestAudit.logout === false && guestAudit.syncedRow === false && guestAudit.status === '游客浏览' && guestAudit.pill === '游客' && guestAudit.emptyHint === true, JSON.stringify({ logout: guestAudit.logout, synced: guestAudit.syncedRow, status: guestAudit.status, pill: guestAudit.pill, emptyHint: guestAudit.emptyHint }))
await shot('guest2-3-settings-guest')

// 登录页往返
await click('.guest-login-btn'); await sleep(2600)
ok('④ 点击登录引导进入登录页', (await hash()).indexOf('/pages/login/login') >= 0, 'hash=' + await hash())
const loginAudit = await evl(`(() => {
  const main = document.querySelector('.login-btn');
  const browse = document.querySelector('.browse-btn');
  const back = document.querySelector('.back-btn');
  return { main: main ? main.innerText.trim() : null, browse: browse ? browse.innerText.trim() : null, back: !!back };
})()`)
ok('④ 登录页有主登录按钮 + 先体验按钮 + 返回键', !!loginAudit.main && !!loginAudit.browse && loginAudit.back === true, JSON.stringify(loginAudit))
await click('.back-btn'); await sleep(1800)
ok('④ 登录页返回键可回到设置页', (await hash()).indexOf('/pages/settings/settings') >= 0, 'hash=' + await hash())
await click('.guest-login-btn'); await sleep(2400)
await click('.browse-btn'); await sleep(3800)
ok('④ 先体验回到首页且仍是游客空态', isHome(await hash()) && !(await evl(`!!document.querySelector('.login-page')`)) && (await evl(`!!document.querySelector('.onboarding-card')`)) === true, 'hash=' + await hash())

// 首页点记一笔 → 弹窗确认一键登录 → 自动注册登录并继续进入记账页
await click('.hero-cta'); await sleep(800)
const m3 = await modalInfo()
ok('⑤ 记一笔弹窗待确认', m3 != null && m3.title === '微信一键登录', JSON.stringify(m3))
await click('.uni-modal-dialog__action--confirm'); await sleep(5200)
const afterLoginHash = await hash()
ok('⑤ 确认一键登录后继续进入记账页', afterLoginHash.indexOf('/pages/record-edit/record-edit') >= 0, 'hash=' + afterLoginHash)
await shot('guest2-4-record-edit-after-login')

// 设置页此时应恢复为已登录状态
await goto(urlOf('/pages/settings/settings'))
const loggedAudit = await evl(`(() => ({
  logout: !!document.querySelector('.logout-row'),
  guest: !!document.querySelector('.guest-foot'),
  status: (document.querySelector('.profile-status') || {}).innerText || ''
}))()`)
ok('⑤ 一键登录后恢复已登录设置页（与个人账号绑定）', loggedAudit.logout === true && loggedAudit.guest === false && loggedAudit.status.indexOf('演示模式') >= 0, JSON.stringify(loggedAudit))

console.log(`\n合计失败 ${fail} 项；运行时异常 ${errors.length} 条`)
if (errors.length) console.log(JSON.stringify(errors[0]).slice(0, 400))
ws.close()
process.exit(fail ? 1 : 0)
