import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  allowedNow,
  nextSlot,
  oauthStart,
  exchangeCode,
  refresh,
  revoke,
  rules,
  validateX,
  publish,
  reconcile,
  metrics,
  publishCost,
  type DeliveryHooks,
  type XToken,
} from '../lib/delivery'
import { newRole, defaultSettings } from '../lib/shared'
import type { Role, Draft, State, Topic } from '../lib/types'

const time = '2026-05-01T10:00:00.000Z'
const at = new Date(time)
const role: Role = { ...newRole(), id: 'frontier', timezone: 'UTC', channels: ['short', 'thread', 'image'] }
const draft: Draft = {
  id: 'draft',
  roleId: role.id,
  title: '工具更新',
  body: 'GitHub 团队发布新的开发工具，包含工作流检查功能。',
  format: 'short',
  topicIds: ['news'],
  status: 'sending',
  revision: 1,
  approvedRevision: 1,
  createdAt: time,
  updatedAt: time,
  scheduledAt: time,
  approvedAt: time,
  attemptedAt: time,
  tags: [],
  checks: [],
  slides: [],
  angle: '发布范围',
}
const topic: Topic = {
  id: 'news',
  title: draft.title,
  summary: draft.body,
  conflicts: [],
  facts: [],
  createdAt: time,
  updatedAt: time,
  verification: 'verified',
  scores: {
    frontier: {
      value: 94,
      status: 'priority',
      parts: [30, 20, 15, 14, 10, 5],
      reasons: [],
      similar: [],
      matches: [],
    },
  },
  evidence: [
    {
      title: draft.title,
      text: draft.body,
      url: 'https://github.blog/changelog/example',
      trust: 'official',
      weight: 100,
      fetchedAt: time,
    },
  ],
}
const state: State = {
  roles: [role],
  topics: [topic],
  sources: [],
  drafts: [draft],
  assets: [],
  settings: defaultSettings,
}

const config = {
  clientId: 'client',
  clientSecret: 'secret',
  redirectUri: 'https://orbit.example/api/oauth/callback',
}
const token: XToken = {
  accessToken: 'sample',
  refreshToken: 'refresh',
  userId: '12',
  username: 'example',
  expiresAt: Date.now() + 7_200_000,
}
const hook = (): DeliveryHooks => ({
  charge: async () => {},
  saveToken: async () => {},
  beforeSend: async () => {},
  progress: async () => {},
})

type RequestLog = { url: string; options: RequestInit }
function network(t: TestContext, respond: (index: number) => Response) {
  const calls: RequestLog[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    calls.push({ url, options })
    return respond(calls.length - 1)
  })
  return calls
}

test('PKCE uses unique state and verifier, restricted scopes and explicit loopback/HTTPS redirects', () => {
  const first = oauthStart(config)
  const other = oauthStart(config)
  assert.notEqual(first.state, other.state)
  assert.notEqual(first.verifier, other.verifier)
  const parsed = new URL(first.url)
  assert.equal(parsed.origin, 'https://x.com')
  const params = parsed.searchParams
  assert.equal(params.get('state'), first.state)
  assert.equal(params.get('redirect_uri'), config.redirectUri)
  assert.equal(params.get('code_challenge_method'), 'S256')
  assert.equal(params.get('code_challenge'), createHash('sha256').update(first.verifier).digest('base64url'))
  assert.equal(params.get('scope'), 'tweet.read tweet.write users.read media offline.access')
  assert(!first.url.includes(first.verifier) && !first.url.includes(config.clientSecret))
  assert.throws(() => oauthStart({ ...config, redirectUri: 'http://outside.example/callback' }))
  assert.doesNotThrow(() =>
    oauthStart({ ...config, redirectUri: 'http://127.0.0.1:3210/api/oauth/callback' }),
  )
})

test('code exchange, refresh rotation and revocation stay server side', async (t) => {
  const calls = network(t, (i) => {
    if (i === 1) return Response.json({ data: { id: '12', username: 'example' } })
    if (i >= 3) return new Response(null, { status: 204 })
    return Response.json({ access_token: 'auth' + i, refresh_token: 'grant' + i, expires_in: 7200 })
  })
  const costs: number[] = []
  const { verifier } = oauthStart(config)
  const connected = await exchangeCode(config, 'a/code', verifier, async (_, amount) => {
    costs.push(amount)
  })
  assert.equal(connected.username, 'example')
  assert.equal(connected.userId, '12')
  assert.equal(connected.accessToken, 'auth0')
  assert.deepEqual(costs, [0.01])
  assert.equal(calls[0].url, 'https://api.x.com/2/oauth2/token')
  assert.equal(
    new Headers(calls[0].options.headers).get('Authorization'),
    'Basic ' + Buffer.from('client:secret').toString('base64'),
  )
  const params = calls[0].options.body as URLSearchParams
  assert.equal(params.get('code_verifier'), verifier)
  assert.equal(params.get('code'), 'a/code')
  assert.equal(new Headers(calls[1].options.headers).get('Authorization'), 'Bearer auth0')
  assert.strictEqual(await refresh(config, connected), connected)
  const rotated = await refresh(config, { ...connected, expiresAt: 1 })
  assert.equal(rotated.refreshToken, 'grant2')
  assert.equal((calls[2].options.body as URLSearchParams).get('refresh_token'), 'grant0')
  await revoke(config, rotated)
  assert.deepEqual(
    calls.slice(3).map((c) => (c.options.body as URLSearchParams).get('token')),
    ['grant2', 'auth2'],
  )
  assert(
    calls.every(
      (c) => c.options.redirect === 'error' && c.options.cache === 'no-store' && !c.url.includes('auth0'),
    ),
  )
})

test('weekday/quiet boundaries use role timezone and pause across midnight', () => {
  const r = { ...role, timezone: 'Asia/Tokyo', weekdays: [5] }
  assert.equal(allowedNow(r, new Date('2026-04-30T21:59Z')), false)
  assert.equal(allowedNow(r, new Date('2026-04-30T22:00Z')), true)
  assert.equal(allowedNow(r, new Date('2026-05-01T14:00Z')), false)
  assert.equal(allowedNow(r, new Date('2026-05-02T01:00Z')), false)
  assert.equal(nextSlot(r, [], new Date('2026-05-01T14:00Z')), '2026-05-07T22:00:00.000Z')
  assert.throws(() => nextSlot({ ...role, timezone: 'Invalid/Zone' }, []))
})

test('future slot respects daily limit, interval, explicit times and reservations', () => {
  const r = { ...role, times: ['10:00', '10:30', '17:00'] }
  const reservations: Draft[] = [{ ...draft, status: 'scheduled' }]
  assert.equal(nextSlot(r, reservations, at), '2026-05-01T17:00:00.000Z')
  assert.equal(nextSlot({ ...r, dailyLimit: 1 }, reservations, at), '2026-05-02T10:00:00.000Z')
  assert.equal(nextSlot({ ...r, times: [] }, reservations, at), '2026-05-01T11:00:00.000Z')
  assert.equal(nextSlot(r, [{ ...draft, status: 'paused' }], at), time)
  assert.throws(() => nextSlot({ ...r, times: ['01:00'] }, [], at), /没有可用/)
})

test('DST gaps are skipped and a repeated wall-clock slot is used only once', () => {
  const r = { ...role, timezone: 'America/Los_Angeles', quietStart: '00:00', quietEnd: '00:00' }
  assert.equal(
    nextSlot({ ...r, times: ['02:30'] }, [], new Date('2026-03-08T08:00Z')),
    '2026-03-09T09:30:00.000Z',
  )
  assert.equal(
    nextSlot({ ...r, times: ['01:30'] }, [], new Date('2026-11-01T07:00Z')),
    '2026-11-01T08:30:00.000Z',
  )
  assert.equal(
    nextSlot({ ...r, times: ['01:30'] }, [], new Date('2026-11-01T08:45Z')),
    '2026-11-02T09:30:00.000Z',
  )
})

test('publish checks independently enforce revocation, approval, revision and evidence', () => {
  assert.deepEqual(rules(role, draft, state, at), [])
  assert(rules(role, draft, { ...state, settings: { ...state.settings, paused: true } }, at).length)
  assert(rules({ ...role, active: false }, draft, state, at).length)
  assert(rules({ ...role, mode: 'create' }, draft, state, at).length)
  assert(rules(role, { ...draft, approvedAt: undefined }, state, at).length)
  assert(rules(role, { ...draft, revision: 2 }, state, at).length)
  assert(rules(role, { ...draft, status: 'review' }, state, at).length)
  assert(rules(role, { ...draft, format: 'instagram' }, state, at).length)
  assert(rules(role, { ...draft, checks: ['价格未核实'] }, state, at).length)
  assert(rules(role, { ...draft, topicIds: ['missing'] }, state, at).length)
  assert(rules(role, draft, { ...state, topics: [{ ...topic, conflicts: ['数字存在冲突'] }] }, at).length)
  assert(
    rules(role, draft, { ...state, topics: [{ ...topic, updatedAt: '2026-05-01T10:00:01Z' }] }, at).length,
  )
})

test('automatic publication requires consent, a priority official source and no conflict', () => {
  const autoRole: Role = { ...role, mode: 'auto', automatedLabel: true }
  const autoDraft = { ...draft, auto: true, approvedAt: undefined }
  assert.deepEqual(rules(autoRole, autoDraft, state, at), [])
  assert(rules(role, autoDraft, state, at).length)
  assert(rules({ ...autoRole, automatedLabel: false }, autoDraft, state, at).length)
  for (const verification of ['secondary', 'unverified', 'conflict'] as const) {
    assert(rules(autoRole, autoDraft, { ...state, topics: [{ ...topic, verification }] }, at).length)
  }
  assert(
    rules(
      autoRole,
      autoDraft,
      {
        ...state,
        topics: [
          { ...topic, scores: { frontier: { ...topic.scores.frontier, value: 81, status: 'candidate' } } },
        ],
      },
      at,
    ).length,
  )
})

test('similar text across accounts and prior unconfirmed sends are blocked', () => {
  for (const status of ['uncertain', 'published', 'sending'] as const) {
    const other = {
      ...draft,
      id: 'other',
      roleId: 'design',
      status,
      body: draft.body + '！ https://example.com/new',
    }
    assert.match(rules(role, draft, { ...state, drafts: [draft, other] }, at).join(), /重复/)
  }
  assert(validateX({ ...draft, body: '看看 X 热搜榜' }).length)
  assert(validateX({ ...draft, body: 'Hello @other' }).length)
  assert(validateX({ ...draft, body: '中'.repeat(141) }).length)
  assert.deepEqual(validateX({ ...draft, body: '中'.repeat(140) }), [])
})

test('thread reserves spend first and only replies to the immediately preceding own post', async (t) => {
  const calls = network(t, (i) => Response.json({ data: { id: String(100 + i) } }))
  const collected: string[][] = []
  const spend: number[] = []
  const thread: Draft = { ...draft, format: 'thread', body: '第一段\n---\n阅读原文 https://github.blog/news' }
  const result = await publish(config, token, thread, [], {
    ...hook(),
    charge: async (_, cost) => {
      spend.push(cost)
    },
    progress: async (ids) => {
      collected.push(ids)
    },
  })
  assert.equal(result.status, 'published')
  assert.equal(publishCost(thread), 0.215)
  assert.deepEqual(spend, [0.215])
  assert.deepEqual(collected, [['100'], ['100', '101']])
  assert.deepEqual(JSON.parse(String(calls[0].options.body)), { text: '第一段' })
  assert.deepEqual(JSON.parse(String(calls[1].options.body)), {
    text: '阅读原文 https://github.blog/news',
    reply: { in_reply_to_tweet_id: '100' },
  })
  assert.notEqual(
    new Headers(calls[0].options.headers).get('Idempotency-Key'),
    new Headers(calls[1].options.headers).get('Idempotency-Key'),
  )
})

test('image upload is separate, id passed on creation and partial pause halts delivery', async (t) => {
  const calls = network(t, (i) => Response.json({ data: { id: String(201 + i) } }))
  const image = { ...draft, format: 'image' as const }
  const result = await publish(config, token, image, [Buffer.from('test')], hook())
  assert.equal(result.status, 'published')
  assert.equal(calls[0].url, 'https://api.x.com/2/media/upload')
  assert.deepEqual(JSON.parse(String(calls[0].options.body)), {
    media_category: 'tweet_image',
    media: 'dGVzdA==',
  })
  assert.deepEqual(JSON.parse(String(calls[1].options.body)).media, { media_ids: ['201'] })
  let paused = false
  const partial = await publish(
    config,
    token,
    { ...draft, format: 'thread', body: 'Part one\n---\n另一条内容' },
    [],
    {
      ...hook(),
      progress: async () => {
        paused = true
      },
      beforeSend: async () => {
        if (paused) throw new Error('已暂停')
      },
    },
  )
  assert.equal(partial.status, 'uncertain')
  assert.deepEqual(partial.postIds, ['203'])
  assert.equal(calls.length, 3)
})

test('budget exhaustion or stale approval produces zero outgoing calls', async (t) => {
  const calls = network(t, () => Response.json({}))
  const denied = await publish(config, token, draft, [], {
    ...hook(),
    charge: async () => {
      throw new Error('超出预算')
    },
  })
  assert.equal(denied.status, 'failed')
  assert.match(denied.error!, /预算/)
  assert.equal((await publish(config, token, { ...draft, revision: 2 }, [], hook())).status, 'failed')
  assert.equal(calls.length, 0)
})

test('timeout reconciles one matching authored post including expanded URLs, never retries', async (t) => {
  const calls = network(t, (i) => {
    if (!i) throw new Error('timeout')
    return Response.json({
      data: [
        {
          author_id: token.userId,
          id: '1000',
          text: '阅读原文 https://t.co/abc',
          created_at: time,
          entities: {
            urls: [{ url: 'https://t.co/abc', expanded_url: 'https://github.blog/changelog/news' }],
          },
        },
      ],
    })
  })
  const result = await publish(
    config,
    token,
    { ...draft, body: '阅读原文 https://github.blog/changelog/news' },
    [],
    hook(),
  )
  assert.deepEqual(result, { status: 'published', postIds: ['1000'] })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].options.method, 'POST')
  assert(calls[1].url.startsWith('https://api.x.com/2/users/12/tweets?'))
  assert.equal(calls[1].options.method ?? 'GET', 'GET')
})

test('ambiguous timeline, account mismatch, timeout or wrong reply remain read-only after restart', async (t) => {
  const entry = { id: '36', author_id: token.userId, text: draft.body, created_at: time }
  const calls = network(t, (i) => {
    if (i === 0) return new Response('Failure', { status: 503 })
    return Response.json({
      data: [
        [],
        [entry, { ...entry, id: '42' }],
        [{ ...entry, author_id: '54321' }],
        [{ ...entry, created_at: '2026-04-26T09:00:00Z' }],
        [{ ...entry, referenced_posts: [{ type: 'replied_to', id: '800' }] }],
      ][i - 1],
    })
  })
  const result = await publish(config, token, draft, [], hook())
  assert.equal(result.status, 'uncertain')
  const recovered = { ...draft, ...result }
  for (let i = 0; i < 4; i++)
    assert.equal((await reconcile(token, recovered, hook().charge)).status, 'uncertain')
  assert.equal((await publish(config, token, recovered, [], hook())).status, 'uncertain')
  assert.equal(calls.length, 6)
  assert.equal(calls.filter((c) => c.options.method === 'POST').length, 1)
})

test('post metrics restrict IDs and charge once per read', async (t) => {
  const calls = network(t, () =>
    Response.json({ data: { id: '83', public_metrics: { like_count: 5, impression_count: 100 } } }),
  )
  const costs: number[] = []
  await assert.rejects(() => metrics(token, '../../unknown', hook().charge))
  const result = await metrics(token, '83', async (_, amount) => {
    costs.push(amount)
  })
  assert.deepEqual(result, { like_count: 5, impression_count: 100 })
  assert.deepEqual(costs, [0.005])
  assert.equal(calls.length, 1)
})

test('metrics accepts either X fields spelling on read-only requests', async (t) => {
  const calls = network(t, (i) =>
    i === 0
      ? new Response(null, { status: 400 })
      : Response.json({ data: { id: '1001', public_metrics: { repost_count: 2 } } }),
  )
  const result = await metrics(token, '1001', hook().charge)
  assert.equal(result.repost_count, 2)
  assert.equal(calls.length, 2)
  assert(calls.every((c) => (c.options.method ?? 'GET') === 'GET'))
  assert(calls[0].url.includes('tweet.fields=public_metrics'))
  assert(calls[1].url.includes('post.fields=public_metrics'))
})

test('simulated seven days across three roles never bypass pause, revisions, caps or cross-account dedupe', () => {
  const roles = ['Asia/Tokyo', 'America/New_York', 'Europe/London'].map((timezone, i) => ({
    ...role,
    timezone,
    id: 'demo' + i,
    dailyLimit: 1,
    quietStart: '00:00',
    quietEnd: '00:00',
  }))
  const angles = [
    [
      '终端支持离线补全',
      '管理面板可查看资源消耗',
      '新编译工具加入增量缓存',
      '升级日志收录调试快捷键',
      '开发团队更新错误排查指南',
      '编辑器加入文件预览',
      '插件市场支持地区筛选',
    ],
    [
      '系统新增高对比色设计规范',
      '动画面板加入运动曲线',
      '图标库发布图形导出工具',
      '中文字体新增小字号字重',
      '移动端界面工具增加辅助线',
      '排版模板可自定义行距',
      '画板启用网格对齐',
    ],
    [
      '独立团队分享定价经验',
      '小商家开放线下自提服务',
      '订阅邮件增加退订分析',
      '会员计划启用按季付款',
      '创业者公开访谈记录',
      '店铺可直接查看转化路径',
      '电子发票系统支持退款',
    ],
  ]
  const history: Draft[] = []
  for (let day = 0; day < 7; day++) {
    const when = new Date(at.valueOf() + day * 86_400_000)
    const timestamp = when.toISOString()
    const news: Topic = {
      ...topic,
      id: 'event-' + day,
      updatedAt: timestamp,
      createdAt: timestamp,
      scores: Object.fromEntries(roles.map((r) => [r.id, topic.scores.frontier])),
    }
    const snapshot: State = { ...state, roles, topics: [news], drafts: history }
    for (const [i, r] of roles.entries()) {
      const item: Draft = {
        ...draft,
        id: r.id + day,
        roleId: r.id,
        topicIds: [news.id],
        body: angles[i][day],
        scheduledAt: timestamp,
        approvedAt: timestamp,
        createdAt: timestamp,
        attemptedAt: timestamp,
      }
      assert.equal(nextSlot(r, history, when), timestamp)
      assert(rules(r, item, { ...snapshot, settings: { ...defaultSettings, paused: true } }, when).length)
      assert(rules(r, { ...item, revision: 2 }, snapshot, when).length)
      if (i) assert.match(rules(r, { ...item, body: angles[0][day] }, snapshot, when).join(), /重复/)
      assert.deepEqual(rules(r, item, snapshot, when), [])
      history.push({ ...item, status: 'published', publishedAt: timestamp })
      assert.match(rules(r, { ...item, id: 'extra', body: '额外稿件' }, snapshot, when).join(), /上限/)
    }
  }
  assert.equal(history.length, 21)
})
