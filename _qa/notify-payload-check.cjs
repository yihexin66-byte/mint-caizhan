// 校验 mint-notify 组装的订阅消息 data 是否满足微信字段类型限制。
// 做法：把 index.js 源码塞进 new Function，注入 stub 的 require('./config.js') 和 uniCloud.httpclient，
// 直接调 sendSubscribeMessage，抓下发给 api.weixin.qq.com 的 body.data。
// 用法：node _qa/notify-payload-check.cjs
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const FN_DIR = path.join(ROOT, 'uniCloud-alipay/cloudfunctions/mint-notify')
const config = require(path.join(FN_DIR, 'config.js'))
const src = fs.readFileSync(path.join(FN_DIR, 'index.js'), 'utf8')

let captured = null
const uniCloudStub = {
  httpclient: {
    request: async (url, opts) => {
      captured = { url, body: opts.data }
      return { data: { errcode: 0, errmsg: 'ok' } }
    }
  }
}

const m = { exports: {} }
const requireStub = p => (p.indexOf('config') >= 0 ? config : require(p))
const wrapped = src + '\nmodule.exports.__t = { sendSubscribeMessage };'
// eslint-disable-next-line no-new-func
new Function('module', 'exports', 'require', 'uniCloud', wrapped)(m, m.exports, requireStub, uniCloudStub)

// 模板「记账预算提醒」(编号 3711) 的真实键位与类型，来自后台模板详情页
const TEMPLATE_FIELDS = {
  thing4: { name: '备注', max: 20, kind: 'thing' },
  phrase2: { name: '预算类型', max: 5, kind: 'phrase' },
  amount3: { name: '剩余预算', max: null, kind: 'amount' },
  amount6: { name: '账户阈值', max: null, kind: 'amount' }
}
const HAN = /^[一-龥]+$/
const AMOUNT = /^[^\w\s]\d+(\.\d{1,2})?$/ // 1 个币种符号 + 数字（可带小数）

const CASES = [
  ['zh 餐饮 未超支', { openid: 'o1', locale: 'zh' }, { categoryId: 'food', amount: 3000, currency: 'CNY' }, 2600],
  ['zh 本月总预算', { openid: 'o2', locale: 'zh' }, { categoryId: 'all', amount: 8000, currency: 'CNY' }, 8000],
  ['en USD 已超支', { openid: 'o3', locale: 'en' }, { categoryId: 'transport', amount: 200, currency: 'USD' }, 260],
  ['JPY 小数', { openid: 'o4', locale: 'zh' }, { categoryId: 'shopping', amount: 50000.5, currency: 'JPY' }, 12345.67],
  ['HKD 符号', { openid: 'o5', locale: 'zh' }, { categoryId: 'debt_pay', amount: 1000, currency: 'HKD' }, 999.99],
  ['未知分类', { openid: 'o6', locale: 'en' }, { categoryId: 'nope', amount: 0, currency: 'CNY' }, 10]
]

async function main () {
  let fail = 0
  for (const [label, settings, budget, spent] of CASES) {
    captured = null
    await m.exports.__t.sendSubscribeMessage('fake_token', settings, budget, spent)
    const data = captured.body.data
    const keys = Object.keys(data)
    const problems = []
    if (keys.length !== 4) problems.push('字段数=' + keys.length)
    for (const k of keys) {
      const spec = TEMPLATE_FIELDS[k]
      if (!spec) { problems.push('模板里没有键 ' + k); continue }
      const v = String(data[k].value)
      if (spec.max && v.length > spec.max) problems.push(k + ' 超长 ' + v.length + '>' + spec.max + ' :: ' + v)
      if (spec.kind === 'phrase' && !HAN.test(v)) problems.push(k + ' phrase 必须是纯汉字 :: ' + v)
      if (spec.kind === 'phrase' && v.length > 5) problems.push(k + ' phrase 超 5 汉字 :: ' + v)
      if (spec.kind === 'amount' && !AMOUNT.test(v)) problems.push(k + ' amount 格式非法 :: ' + v)
    }
    const missing = Object.keys(TEMPLATE_FIELDS).filter(k => keys.indexOf(k) < 0)
    if (missing.length) problems.push('缺字段 ' + missing.join(','))
    const shown = keys.map(k => k + '=' + data[k].value).join(' | ')
    if (problems.length) { fail++; console.log('✗ ' + label + ' :: ' + shown + '\n   ' + problems.join('\n   ')) }
    else console.log('✓ ' + label + ' :: ' + shown)
    if (captured.body.template_id !== config.SUBSCRIBE_TEMPLATE_ID) { fail++; console.log('✗ template_id 与 config 不一致') }
    if (captured.body.page !== config.SUBSCRIBE_PAGE) { fail++; console.log('✗ page 与 config 不一致') }
  }
  console.log(fail ? '\n' + fail + ' 项不通过' : '\n全部通过：4 个字段键位、类型与长度都符合模板')
  process.exit(fail ? 1 : 0)
}

main()
