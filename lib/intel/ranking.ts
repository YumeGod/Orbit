import type { Raw, Role, Topic, Score } from '../types'

const substitutions: [RegExp, string][] = [
  [/github\s*copilot|git\s*hub\s*コパイロット/gi, ' copilot '],
  [/visual studio code|vs\s*code/gi, ' vscode '],
  [
    /(?:自动)?生成(?:图片|图像)|(?:ai\s*)?(?:图像生成|图片生成|生图|画像生成|image\s+generation)/gi,
    ' imagegeneration ',
  ],
  [
    /正式开放|正式推出|正式发布|全面开放|正式上线|全面推出|一般提供|generally available|general availability|\bga\b/gi,
    ' available ',
  ],
  [/人工智能|生成式\s*ai|\bartificial intelligence\b/gi, ' ai '],
  [/智能体|エージェント|\bagents?\b/gi, ' agent '],
  [/代码补全|code completions?/gi, ' codecompletion '],
  [/开源|オープンソース|open[- ]source/gi, ' opensource '],
  [/模型|モデル|\bmodels?\b/gi, ' model '],
  [/智能编程|编程|编码|コーディング|\bcoding\b/gi, ' coding '],
  [/开发者|开发人员|開発者|\bdevelopers?\b/gi, ' developer '],
  [/工具|ツール|\btools?\b/gi, ' tool '],
]
const normalize = (s: string) =>
  substitutions
    .reduce((t, [pat, repl]) => t.replace(pat, repl), s.normalize('NFKC').toLowerCase())
    .replace(/\s+/g, ' ')
    .trim()
const common = new Set(
  '为 是 的 和 在 与 已 将 及 了 中 从 对 进行 目前 日 月 年 现 正式 最新 全新 功能 介绍 关于 现已 支持 發布 发布 公布 宣布 推出 上线 更新 新增 推送 开放 启用 全球 首次 使用 关注 报道 通过 上周 今天 今日 昨日 新闻 最新消息 快讯 独家 the and now out that these are of from with for as on an this by to it a or is was in at how about into new released release releases launches launch launched introduces announces announced update adds available'.split(
    ' ',
  ),
)
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const tokenCache = new Map<string, Set<string>>()
export function tokens(text: string): Set<string> {
  const key = text.slice(0, 320)
  const cache = tokenCache.get(key)
  if (cache) return cache
  const t = new Set<string>()
  for (const i of segmenter.segment(normalize(key))) {
    if (i.isWordLike && !common.has(i.segment) && i.segment.length > 1) t.add(i.segment)
  }
  if (tokenCache.size >= 5000) tokenCache.clear()
  tokenCache.set(key, t)
  return t
}

export function similarity(a: string, b: string) {
  if (a === b && a) return 1
  const left = tokens(a),
    right = tokens(b)
  if (!left.size || !right.size) return 0
  let n = 0
  for (const k of left) if (right.has(k)) n++
  return n < 2 ? 0 : (2 * n) / (left.size + right.size)
}

function contains(text: string, needle: string) {
  if (!needle) return false
  if (/^[a-z0-9 -]+$/i.test(needle)) {
    const suffix = /[a-z]$/i.test(needle) ? 's?' : ''
    return new RegExp('(?<![a-z0-9])' + needle + suffix + '(?![a-z0-9])', 'i').test(text)
  }
  return text.includes(needle)
}
const clamp = (n: number) => Math.min(1, Math.max(0, n))
export const trustLevel = (r: Raw) =>
  Math.round({ official: 100, media: 78, unknown: 48 }[r.trust] * (0.6 + 0.4 * clamp(r.weight / 100)))
// Reposts and manual submissions cannot refresh an old primary source.
const latest = (topic: Topic) => {
  const primary = topic.evidence.filter((r) => r.trust === 'official')
  const origin = primary.length ? primary : topic.evidence
  const dates = origin.flatMap((r) => (r.publishedAt ? [Date.parse(r.publishedAt)] : []))
  return dates.length ? Math.max(...dates) : Date.parse(topic.createdAt)
}
const ageHours = (t: Topic, now: number) => Math.max(0, (now - latest(t)) / 3600000)

export const screenProfile = (r: Role) =>
  JSON.stringify([r.positioning, r.audience, r.goal, r.keywords, r.exclude, r.prompt.slice(0, 1800)])

export function score(role: Role, topic: Topic, history: Topic[] = [], now = Date.now()): Score {
  const titles = topic.evidence.map((i) => i.title).join(' ') || topic.title
  const text = [titles, ...topic.evidence.map((i) => i.text)].join(' ')
  const original = text.toLowerCase()
  const normalized = normalize(text)
  const normalizedTitle = normalize(titles)
  const keywords = [...new Set(role.keywords.filter((k) => k.trim()))]
  const matches = keywords.filter(
    (k) => contains(normalized, normalize(k)) || contains(original, k.trim().toLowerCase()),
  )
  const headlineHits = matches.filter((k) => contains(normalizedTitle, normalize(k)))
  const excludes = role.exclude.filter(
    (k) => contains(normalized, normalize(k)) || contains(original, k.trim().toLowerCase()),
  )
  const inferred = [...tokens(role.positioning + ' ' + role.prompt)]
    .filter((w) => contains(normalized, w))
    .slice(0, 6)
  const historical = history
    .filter((t) => t.id !== topic.id && t.createdAt <= topic.createdAt && !!t.scores[role.id])
    .map((t) => ({ title: t.title, sim: similarity(t.title, topic.title) }))
    .filter((t) => t.sim >= 0.35)
    .sort((a, b) => b.sim - a.sim)
    .slice(0, 4)
  const age = ageHours(topic, now)
  const dated = topic.evidence.some((r) => !!r.publishedAt)
  const timeLabel = dated
    ? age < 1
      ? '发布未满 1 小时'
      : '距发布约 ' + Math.round(age) + ' 小时'
    : '无明确发布日期，按采集时间折算'
  const trust = Math.max(0, ...topic.evidence.map(trustLevel))
  const trustLabel = {
    verified: '有一手证据',
    secondary: '二手来源，需人工审核',
    unverified: '尚待独立核实',
    conflict: '证据冲突，已暂停',
  }[topic.verification]
  const maxAge = role.maxAgeHours
  const relevance = keywords.length
    ? matches.length
      ? clamp(0.54 + 0.15 * matches.length + (headlineHits.length ? 0.19 : 0) + 0.04 * inferred.length)
      : 0
    : inferred.length
      ? clamp(0.65 + 0.13 * inferred.length)
      : 0.4
  const useful =
    /\b(?:how|access|available|usage|enable|fix|api|pricing|tool|feature|try|workflows?|open.source|tutorial|cli|sdk|launch|support)\b|发布|更新|上线|可用|启用|接入|价格|收费|开放|用户|修复|新增|定价|付费|开源|支持|手顺|開始|利用/i.test(
      text,
    )
  const actionable = useful && relevance > 0.5
  const factors = [
    relevance,
    trust / 100,
    (dated ? 1 : 0.65) * clamp(1 - (0.6 * age) / maxAge),
    1 - (historical[0]?.sim || 0) * 0.8,
    actionable ? 0.97 : relevance > 0.5 ? 0.6 : 0.15,
    clamp(topic.facts.length * 0.2 + Math.min(text.length / 600, 0.45)),
  ]
  const fit = topic.evidence.map((e) => e.assessments?.[role.id]).find((a) => a?.key === screenProfile(role))
  if (fit) {
    const ceiling = clamp(fit.fit / 100)
    factors[0] = Math.min(factors[0], 0.38 + 0.62 * ceiling)
    factors[4] = Math.min(factors[4], ceiling)
  }
  const parts = factors.map((n, i) => Math.round(role.weights[i] * n))
  const reasons = [
    keywords.length
      ? matches.length
        ? '命中 ' + matches.join('、')
        : '未命中角色关键词'
      : inferred.length
        ? '与定位相符：' + inferred.join('、')
        : '缺少可辨识的主题词',
    trustLabel + ' · 信任度 ' + trust + '/100',
    timeLabel,
    historical.length ? '与 ' + historical.length + ' 个历史选题相似' : '未发现相似历史选题',
    actionable ? '有与读者相关的功能变化或操作线索' : '对读者的直接用途有限',
    '已提取 ' + topic.facts.length + ' 条可追溯事实',
  ]
  if (fit) reasons[4] += ' · AI 初筛 ' + fit.fit + ' 分，' + fit.reason
  const veto = [
    excludes.length ? '命中排除词：' + excludes.join('、') : '',
    age > maxAge ? '超出 ' + maxAge + ' 小时窗口' : '',
    trust < role.minTrust ? '低于信任门槛 ' + role.minTrust : '',
    topic.conflicts.some((s) => s.includes('指令')) ? '包含指令性内容，禁止自动创作' : '',
  ].filter(Boolean)
  const value = parts.reduce((a, b) => a + b, 0)
  let status: Score['status'] = value >= 85 ? 'priority' : value >= 70 ? 'candidate' : 'archive'
  if (keywords.length && !matches.length) status = 'archive'
  if (status === 'priority' && ['conflict', 'unverified'].includes(topic.verification)) status = 'candidate'
  if (veto.length) {
    status = 'excluded'
    reasons.push(...veto)
  }
  return {
    parts,
    value: veto.length ? 0 : value,
    status,
    matches,
    reasons,
    similar: historical.map((t) => t.title),
  }
}

/** Pure simulation. The estimate uses the role's daily cap and the plan's sample text rates. */
export function trial(role: Role, topics: Topic[], now = Date.now()) {
  const period = topics.filter((t) => ageHours(t, now) <= 168)
  const rows = period
    .map((t) => ({ id: t.id, title: t.title, score: score(role, t, topics, now) }))
    .sort((a, b) => b.score.value - a.score.value)
  const counts = { priority: 0, candidate: 0, archive: 0, excluded: 0 }
  for (const row of rows) counts[row.score.status]++
  const cost = Math.min(
    7 * role.dailyBudget,
    role.monthlyBudget,
    Math.min(7 * role.dailyLimit, counts.priority) * 0.015,
  )
  return { ...counts, cost: Math.round(cost * 1000) / 1000, rows }
}
