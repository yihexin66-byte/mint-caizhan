// 调试用：列出某个选择器命中元素的全部 CSS 规则（判断浅色覆盖为什么没生效）。
// 用法：node _qa/matched.mjs <url> <selector>
import fs from 'node:fs'
const url = process.argv[2] || 'http://localhost:5173/#/pages/settings/settings'
const sel = process.argv[3] || '.page'

const list = await (await fetch('http://localhost:9222/json/list')).json()
const page = list.find(t => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result) }
})
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
const send = (method, params = {}) => new Promise((resolve, reject) => { const c = ++id; pending.set(c, { resolve, reject }); ws.send(JSON.stringify({ id: c, method, params })) })

await send('DOM.enable'); await send('CSS.enable'); await send('Runtime.enable')
await send('Page.navigate', { url })
await new Promise(r => setTimeout(r, 4000))
const doc = await send('DOM.getDocument', { depth: -1, pierce: true })
const q = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel })
if (!q.nodeId) { console.log('未找到', sel); ws.close(); process.exit(1) }
const matched = await send('CSS.getMatchedStylesForNode', { nodeId: q.nodeId })
const rules = (matched.matchedCSSRules || []).map(r => ({
  sel: r.rule?.selector?.text ?? (r.rule?.selectors || []).map(s => s.text).join(','),
  sheet: r.rule?.styleSheetId,
  range: JSON.stringify(r.rule?.selectorRange || {}),
  origin: r.rule.origin,
  bg: (r.rule?.style?.cssProperties || []).filter(p => p.name === 'background-color' && !p.disabled).map(p => p.value + (p.important ? ' !important' : '')).join(';'),
  attrs: (r.rule?.style?.cssProperties || []).filter(p => p.name === 'min-height').map(p => p.value).join(',')
}))
console.log(JSON.stringify(rules.map(r => r.sel + '  <<  ' + r.bg), null, 1))
ws.close()
process.exit(0)
