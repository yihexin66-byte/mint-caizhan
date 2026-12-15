// 主题跟随 QA：验证「跟随微信/系统」这条链路是否真的通。
// 前提：node _qa/serve.mjs 已在 5173 起着静态服务。
// 用法：node _qa/theme-follow-qa.mjs [cdpPort]
//
// 四件事按顺序验，任何一步不对就停下来看输出：
//  1) 空存储 + 系统深色 → 首屏应当是深色（证明 getAppBaseInfo().hostTheme 在 Web 端真能读到）
//  2) 点「浅色」→ 根节点挂上 theme-light，mint_theme_mode 落成 light
//  3) 点「跟随系统」→ 又回到深色（mode=auto，生效值由 systemTheme 决定）
//  4) 不刷新，直接把系统外观改成浅色 → 页面应当自己翻成浅色（证明 onHostThemeChange 注册成功）
const port = Number(process.argv[2] || 9223)
const BASE = 'http://localhost:5173/'
const urlOf = p => BASE + '?qa=' + Date.now() + '#' + p

const list = await (await fetch(`http://localhost:${port}/json/list`)).json()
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
  } else if (msg.method === 'Runtime.exceptionThrown') {
    errors.push(msg.params.exceptionDetails?.exception?.description || 'exception')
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

const PROBE = `(() => {
  const lightEl = document.querySelector('[class~="theme-light"]');
  const sub = document.querySelector('.pref-sub');
  const segs = [...document.querySelectorAll('.seg-item')].map(el => ({
    label: el.innerText.trim(),
    active: el.className.indexOf('seg-item-active') >= 0
  }));
  return {
    effective: lightEl ? 'light' : 'dark',
    mediaDark: matchMedia('(prefers-color-scheme: dark)').matches,
    mode: localStorage.getItem('mint_theme_mode'),
    storedTheme: localStorage.getItem('mint_theme'),
    summary: sub ? sub.innerText.trim() : null,
    segs
  };
})()`

async function setMedia(scheme) {
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
}
async function open(path) {
  await send('Page.navigate', { url: urlOf(path) })
  await sleep(3200)
}
async function clickSeg(label) {
  const r = await evl(`(() => {
    const hit = [...document.querySelectorAll('.seg-item')].find(el => el.innerText.trim() === '${label}');
    if (!hit) return 'MISSING';
    hit.click();
    return 'OK';
  })()`)
  await sleep(900)
  return r
}

const results = []
function check(step, probe, expect) {
  const got = probe && probe.effective
  const pass = got === expect
  results.push({ step, pass, expect, got })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${step}: 生效=${got} 期望=${expect}`)
  console.log('     ', JSON.stringify(probe))
}

await send('Page.enable')
await send('Runtime.enable')
await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Emulation.setTouchEmulationEnabled', { enabled: true })

// 1) 干净存储 + 系统深色
await setMedia('dark')
await send('Page.navigate', { url: BASE + '?clear=1' })
await sleep(1200)
await evl(`localStorage.clear(); 'cleared'`)
await open('/pages/settings/settings')
const p1 = await evl(PROBE)
check('1 空存储 + 系统深色 → 跟随成深色', p1, 'dark')

// 2) 手动浅色
const c2 = await clickSeg('浅色')
const p2 = await evl(PROBE)
console.log(`     点击「浅色」=${c2}`)
check('2 手动浅色 → 浅色且 mode=light', p2, 'light')

// 3) 回到跟随（此刻系统仍是深色）
const c3 = await clickSeg('跟随系统')
const p3 = await evl(PROBE)
console.log(`     点击「跟随系统」=${c3}`)
check('3 跟随系统 + 深色 → 深色', p3, 'dark')

// 4) 不刷新，直接把外观改成浅色，看 onHostThemeChange 有没有把页面带过来
await setMedia('light')
await sleep(1500)
const p4 = await evl(PROBE)
check('4 运行中切系统浅色 → 自动跟随（onHostThemeChange）', p4, 'light')

// 5) 反向：运行中切回深色
await setMedia('dark')
await sleep(1500)
const p5 = await evl(PROBE)
check('5 运行中切回系统深色 → 自动跟随', p5, 'dark')

// 6) 手动深色后，系统变化不应再影响页面
await clickSeg('深色')
await setMedia('light')
await sleep(1500)
const p6 = await evl(PROBE)
check('6 手动锁定深色 → 系统浅色不该覆盖', p6, 'dark')

console.log('\n=== 汇总 ===')
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.step}`)
console.log('模式/标签：', JSON.stringify((p1 && p1.segs) || []))
if (errors.length) console.log('JS 异常：', errors.slice(0, 5))
process.exit(results.some(r => !r.pass) ? 1 : 0)
