// 差异探测：确认「记账预算提醒」的字段键位与格式在微信服务端是否被接受。
// 全部用假 openid —— 消息不可能投递给任何人，只观察微信先校验哪一层。
// 用法：node _qa/wx-subscribe-probe.cjs
// 注意：只打印 errcode/errmsg，绝不打印 access_token、AppSecret 或模板 ID。
const path = require('node:path')

const FN = path.join(path.resolve(__dirname, '..'), 'uniCloud-alipay/cloudfunctions/mint-notify')
const cfg = require(path.join(FN, 'config.js'))

async function postJson (url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  return res.json()
}

const CASES = [
  ['A 本次采用的键位+格式', {
    thing4: { value: '预算提醒：已用 87%' },
    phrase2: { value: '餐饮' },
    amount3: { value: '¥400.00' },
    amount6: { value: '¥3000.00' }
  }],
  ['B 猜的顺序键位（旧配置）', {
    thing1: { value: '预算提醒' },
    thing2: { value: '餐饮' },
    amount3: { value: '¥2600.00' },
    amount4: { value: '¥3000.00' }
  }],
  ['C 正确键位但旧金额格式', {
    thing4: { value: '预算提醒：已用 87%' },
    phrase2: { value: '餐饮' },
    amount3: { value: 'USD 100.00' },
    amount6: { value: 'USD 200.00' }
  }],
  ['D 正确键位但 phrase 发英文', {
    thing4: { value: '87% used' },
    phrase2: { value: 'Food' },
    amount3: { value: '$0.00' },
    amount6: { value: '$200.00' }
  }],
  ['E 缺一个字段', {
    thing4: { value: '预算提醒：已用 87%' },
    phrase2: { value: '餐饮' },
    amount3: { value: '¥400.00' }
  }]
]

async function main () {
  const tokenRes = await fetch(`https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${cfg.APP_ID}&secret=${cfg.APP_SECRET}`).then(r => r.json())
  if (typeof tokenRes.access_token !== 'string') {
    console.log('拿不到 access_token，errcode=' + tokenRes.errcode + ' errmsg=' + tokenRes.errmsg + '（多半是 IP 白名单）')
    return
  }
  console.log('access_token 获取成功，长度 ' + tokenRes.access_token.length)
  const SEND = 'https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=' + tokenRes.access_token
  const FAKE = 'o_PROBE_no_such_user_0000'

  for (const [label, data] of CASES) {
    const body = { touser: FAKE, template_id: cfg.SUBSCRIBE_TEMPLATE_ID, page: cfg.SUBSCRIBE_PAGE, data }
    const out = await postJson(SEND, body)
    console.log(label.padEnd(26) + ' errcode=' + out.errcode + '  errmsg=' + out.errmsg)
    await new Promise(r => setTimeout(r, 400))
  }
  console.log('\n解读：47003/200001 系=微信在抱怨参数（键位或格式不对）；' +
    '43101(需要引导订阅)/40003(invalid openid) 系=参数层已通过、卡在收件人。' +
    'A 与 B/C/D/E 的错误码不同，就说明键位与格式确实被校验过。')
}

main().catch(err => console.log('探测异常：' + err.message))
