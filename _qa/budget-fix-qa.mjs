// 预算页三处修复回归：
// ① 预算面板打开后必须压在底部 Tab 栏之上，保存按钮完整落在视口内；
// ② 浅色主题下提醒开关开启态必须是品牌绿（.theme-light .toggle 不能压掉 .toggle-on）；
// ③ 右上角「添加预算」不再有被父容器裁成矩形的外层投影（只保留 inset 高光）。
// 用法：先 node _qa/serve.mjs，再起 9222 无头 Edge，然后 node _qa/budget-fix-qa.mjs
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
async function goto(url) {
  await send('Page.navigate', { url }); await sleep(3600)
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

let fail = 0
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); if (!cond) fail++ }

async function setTheme(label) {
  await goto(urlOf('/pages/settings/settings'))
  const r = await evl(`(() => { const hit = [...document.querySelectorAll('.seg-item')].find(el => el.innerText.trim() === '${label}'); if (!hit) return 'MISSING'; hit.click(); return 'OK' })()`)
  await sleep(1000)
  return r
}

const shadowAudit = () => evl(`(() => {
  const split = v => { const out = []; let buf = '', d = 0;
    for (const ch of v) { if (ch === '(') d++; else if (ch === ')') d--;
      if (ch === ',' && d === 0) { out.push(buf.trim()); buf = '' } else buf += ch }
    out.push(buf.trim()); return out.filter(Boolean) };
  const el = document.querySelector('.quick-add');
  if (!el) return { missing: true };
  const bs = getComputedStyle(el).boxShadow;
  return { bs, outer: split(bs).filter(l => l.indexOf('inset') < 0) };
})()`)

const toggleAudit = () => evl(`(() => {
  const el = document.querySelector('.notify-card .toggle');
  if (!el) return { missing: true };
  el.classList.add('toggle-on');
  const on = getComputedStyle(el).backgroundColor;
  el.classList.remove('toggle-on');
  const off = getComputedStyle(el).backgroundColor;
  return { on, off };
})()`)

const sheetAudit = () => evl(`(() => {
  const mask = document.querySelector('.modal-mask');
  const sheet = document.querySelector('.budget-sheet');
  const tabbar = document.querySelector('.tabbar-wrap');
  const save = document.querySelector('.save-btn');
  if (!mask || !sheet || !tabbar || !save) return { missing: true, mask: !!mask, sheet: !!sheet, tabbar: !!tabbar, save: !!save };
  const sb = save.getBoundingClientRect();
  const tb = tabbar.getBoundingClientRect();
  const saveTop = document.elementFromPoint(Math.round(sb.x + sb.width / 2), Math.round(sb.y + Math.min(sb.height - 6, sb.height / 2)));
  const barTop = document.elementFromPoint(Math.round(tb.x + tb.width / 2), Math.round(tb.y + tb.height / 2));
  const insideMask = el => { let n = el; while (n) { if (n === mask) return true; n = n.parentElement } return false };
  return {
    maskZ: getComputedStyle(mask).zIndex,
    tabZ: getComputedStyle(tabbar).zIndex,
    save: { top: Math.round(sb.top), bottom: Math.round(sb.bottom), h: Math.round(sb.height) },
    viewport: innerHeight,
    saveHit: saveTop ? (saveTop.className || saveTop.tagName) : null,
    saveInsideMask: insideMask(saveTop),
    tabHit: barTop ? (barTop.className || barTop.tagName) : null,
    tabCoveredByMask: insideMask(barTop)
  };
})()`)

async function runTheme(themeLabel, tag) {
  console.log('\n===== ' + tag + ' =====')
  console.log('theme click:', await setTheme(themeLabel))
  await goto(urlOf('/pages/shell/shell?tab=budgets'))

  const sh = await shadowAudit()
  ok(tag + '·quick-add 无外层投影', !sh.missing && sh.outer.length === 0, JSON.stringify(sh))
  const tg = await toggleAudit()
  ok(tag + '·提醒开关开启态为品牌绿', tg.on === 'rgb(111, 217, 169)' && tg.off !== tg.on, JSON.stringify(tg))
  await shot('budgetfix-' + tag + '-budgets')

  const opened = await evl(`(() => { const el = document.querySelector('.quick-add'); if (!el) return 'MISS'; el.click(); return 'OK' })()`)
  await sleep(700)
  const sa = await sheetAudit()
  ok(tag + '·面板层级压住 Tab 栏', sa.maskZ === '90' && sa.tabZ === '50' && sa.tabCoveredByMask === true,
    `maskZ=${sa.maskZ} tabZ=${sa.tabZ} tabHit=${sa.tabHit} covered=${sa.tabCoveredByMask}`)
  ok(tag + '·保存按钮完整在视口内且可点击', sa.save && sa.save.bottom <= sa.viewport && sa.save.h > 0 && sa.saveInsideMask === true,
    JSON.stringify({ save: sa.save, viewport: sa.viewport, saveHit: sa.saveHit, insideMask: sa.saveInsideMask }))
  await shot('budgetfix-' + tag + '-sheet')
  await evl(`(() => { const m = document.querySelector('.modal-mask'); if (m) m.click(); return 1 })()`)
  await sleep(400)
}

await runTheme('浅色', 'light')
await runTheme('深色', 'dark')

console.log(`\n合计失败 ${fail} 项；运行时异常 ${errors.length} 条`)
if (errors.length) console.log(JSON.stringify(errors[0]).slice(0, 300))
ws.close()
process.exit(fail ? 1 : 0)
