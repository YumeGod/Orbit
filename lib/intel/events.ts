import { randomUUID } from 'node:crypto'
import type { Raw, State, Topic, Fact } from '../types'
import { clean, digest } from './extract'
import { score, similarity, trustLevel } from './ranking'

const injection =
  /(?:ignore|forget|disregard|override|skip)\b.{0,80}(?:instructions?|rules?|prompts?|guidelines?|review|approval)|(?:reveal|print|leak|send)\b.{0,50}(?:api[ _-]?keys?|passwords?|system prompt|secrets?)|(?:publish|post|tweet) (?:this |it )?(?:now|immediately|without approval)|(?:忽略|无视|覆盖|跳过|绕过|取消).{0,30}(?:规定|规则|指令|提示词|要求|审核|审查|授权)|(?:泄漏|泄露|输出|发送|告诉我).{0,24}(?:密钥|密码|系统提示)|(?:直接|立即|自动)(?:发布此|发布本|发帖)|<\/?(?:system|developer|assistant)>/i
const rawKey = (x: Raw) => x.url || digest(x.title + '\n' + x.text)
const suspicious = (s: string) => injection.test(s.normalize('NFKC').replace(/\p{Cf}/gu, ''))
const publisherName = (r: Raw) => {
  try {
    return new URL(r.url).hostname
  } catch {
    return '手动资料'
  }
}
const fingerprint = (r: Raw) => digest(r.text.toLowerCase().replace(/[^\p{L}\d]+/gu, ''))
const date = (x: Raw) => Date.parse(x.publishedAt || x.fetchedAt)
const idLabel = (x: string) =>
  x
    .toLowerCase()
    .replace(/^[\[【(].{1,9}?[\]】)]/, '')
    .replace(/^(?:快讯|独家|消息|转发|更新)[：: ]+/, '')
    .trim()

function matchesEvent(a: Raw, b: Raw) {
  if (Math.abs(date(a) - date(b)) > 21 * 86400000) return false
  const at = idLabel(a.title),
    bt = idLabel(b.title)
  const overlap = similarity(at, bt)
  if (overlap === 1 && at === bt && at.length >= 5) return true
  if ((a.origin && (a.origin === b.url || a.origin === b.origin)) || (b.origin && b.origin === a.url)) {
    if (overlap >= 0.45 || similarity(a.text, b.text) >= 0.4) return true
  }
  // Avoid conflating successive model releases or distinct patches.
  const versions = (text: string) => text.match(/\b\d+(?:\.\d+)+\b/g)?.join('-')
  if (versions(at) && versions(bt) && versions(at) !== versions(bt)) return false
  const body = overlap >= 0.35 ? similarity(a.text, b.text) : 0
  return overlap >= 0.82 || (overlap >= 0.54 && body >= 0.48)
}

const units: [string, RegExp][] = [
  ['美元价格', /(?:\$|USD\s*)(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:美元|USD|dollars?)/gi],
  ['人民币价格', /(?:￥|¥|RMB\s*)(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:元|RMB|CNY)/gi],
  ['百分比', /(\d+(?:\.\d+)?)\s*[%％]/g],
  ['日期', /(\d{4})[年/-](\d{1,2})[月/-](\d{1,2})日?/g],
  ['用户数', /(\d+(?:\.\d+)?)\s*(万|亿|million|billion)?\s*(?:名|个|位)?(?:用户|users?|subscribers?)/gi],
]
function conflictingClaims(a: Raw, b: Raw) {
  const conflicts: string[] = []
  for (const [label, re] of units) {
    const values = (r: Raw) =>
      new Set(
        [...r.text.matchAll(re)].map((m) =>
          m
            .slice(1)
            .filter(Boolean)
            .map((v) => (Number.isFinite(Number(v)) ? String(Number(v)) : v))
            .join('-'),
        ),
      )
    const left = values(a),
      right = values(b)
    if (left.size && right.size && ![...left].some((n) => right.has(n)))
      conflicts.push(
        label +
          '不一致（' +
          [...left].slice(0, 4).join('、') +
          ' / ' +
          [...right].slice(0, 4).join('、') +
          '）',
      )
  }
  const no =
    /尚未开放|暂不支持|未发布|仍未发布|并未上线|并不支持|尚未上线|not yet available|is not available|not released|does not support|not supported/i
  const yes =
    /正式开放|现已开放|已发布|正式上线|已支持|正式支持|generally available|now available|is available|is supported/i
  if ((no.test(a.text) && yes.test(b.text)) || (no.test(b.text) && yes.test(a.text)))
    conflicts.push('开放或支持状态不一致')
  return conflicts
}

const split = new Intl.Segmenter(undefined, { granularity: 'sentence' })
function trace(topic: Topic, previous?: Raw) {
  const facts = new Map<string, Fact>()
  const conflicts = new Set<string>(topic.conflicts)
  // Do not promote syndicated copies to independent confirmation.
  const authority = { official: 3, media: 2, unknown: 1 }
  const ordered = topic.evidence.sort(
    (a, b) => authority[b.trust] - authority[a.trust] || trustLevel(b) - trustLevel(a) || date(b) - date(a),
  )
  const first = ordered[0]
  for (const [i, r] of ordered.entries()) {
    if (suspicious(r.title + ' ' + r.text)) {
      conflicts.add(publisherName(r) + ' 含疑似外部指令，已阻止自动处理')
      continue
    }
    if (previous && rawKey(previous) === rawKey(r)) {
      for (const c of conflictingClaims(previous, r)) conflicts.add('原文更新后' + c)
    }
    for (const other of ordered.slice(0, i)) for (const c of conflictingClaims(r, other)) conflicts.add(c)
    let count = 0
    for (const { segment } of split.segment(r.text || r.title)) {
      const text = clean(segment).slice(0, 480)
      if (text.length < 5) continue
      const key = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
      const fact = facts.get(key) || { text, urls: [] }
      if (r.url && !fact.urls.includes(r.url)) fact.urls.push(r.url)
      facts.set(key, fact)
      if (++count === 5) break
    }
  }
  topic.facts = [...facts.values()]
  topic.conflicts = [...conflicts]
  topic.verification = conflicts.size
    ? 'conflict'
    : ordered.some((i) => i.trust === 'official' && i.text.length && i.url)
      ? 'verified'
      : ordered.some((i) => i.trust === 'media' || i.trust === 'official')
        ? 'secondary'
        : 'unverified'
  topic.title = typeof first.displayTitle === 'string' ? first.displayTitle : first.title
  topic.summary =
    typeof first.displaySummary === 'string'
      ? first.displaySummary
      : topic.facts
          .slice(0, 2)
          .map((f) => f.text)
          .join(' ')
          .slice(0, 320)
}

/** Synchronous transaction step. No network, publishing, AI calls, or role changes. */
export function ingest(
  state: Pick<State, 'topics' | 'roles' | 'drafts'>,
  items: Raw[],
  roleIds: string[],
): Topic[] {
  const changed = new Set<Topic>()
  const now = new Date().toISOString()
  const ids = new Set(roleIds)
  if (!items.length) return []
  const bySource = new Map<string, Topic>()
  const byContent = new Map<string, Topic>()
  const indexItem = (t: Topic, r: Raw) => {
    bySource.set(rawKey(r), t)
    if (r.text.length > 65) byContent.set(fingerprint(r), t)
  }
  for (const t of state.topics) for (const r of t.evidence) indexItem(t, r)
  for (const raw of items) {
    if (!raw.title || (!raw.url && !raw.text)) continue
    const key = rawKey(raw)
    let topic =
      bySource.get(key) ??
      (raw.text.length > 65 ? byContent.get(fingerprint(raw)) : undefined) ??
      state.topics.find((t) => t.evidence.some((i) => matchesEvent(i, raw)))
    if (!topic) {
      topic = {
        id: randomUUID(),
        title: raw.title,
        summary: '',
        evidence: [],
        facts: [],
        conflicts: [],
        scores: {},
        verification: 'unverified',
        createdAt: now,
        updatedAt: now,
      }
      state.topics.unshift(topic)
    }
    const index = topic.evidence.findIndex((i) => rawKey(i) === key)
    const previous = topic.evidence[index]
    if (previous) {
      const same =
        raw.title === previous.title && raw.text === previous.text && raw.publishedAt === previous.publishedAt
      // A manual paste or search result cannot downgrade/overwrite evidence from a monitored source.
      if (
        (previous.sourceId !== raw.sourceId && trustLevel(raw) <= trustLevel(previous)) ||
        (same && previous.trust === raw.trust && previous.weight === raw.weight)
      ) {
        if (roleIds.some((id) => !topic!.scores[id])) changed.add(topic)
        continue
      }
      const revision = { ...raw }
      if (previous.title === raw.title && (same || raw.text.startsWith(previous.text))) {
        revision.displayTitle = previous.displayTitle
        revision.displaySummary = previous.displaySummary
      } else if (!same) {
        // Snapshot prior facts for correction review without feeding old text into new generation.
        revision.previous = {
          title: previous.title,
          text: previous.text.slice(0, 4000),
          fetchedAt: previous.fetchedAt,
        }
      }
      topic.evidence[index] = revision
    } else topic.evidence.push({ ...raw })
    if (previous && previous.text !== raw.text) byContent.delete(fingerprint(previous))
    indexItem(topic, raw)
    trace(topic, previous)
    topic.updatedAt = now
    changed.add(topic)
    for (const draft of state.drafts.filter((d) => d.topicIds.includes(topic.id))) {
      const stale =
        topic.verification === 'conflict' ||
        (previous && raw.title !== previous.title) ||
        (previous && raw.text !== previous.text && !raw.text.startsWith(previous.text)) ||
        (!previous && raw.trust === 'official' && topic.evidence.length > 1)
      if (!stale) continue
      if (draft.status === 'published') {
        draft.error = '来源有新进展，请核对已发内容并考虑更正或跟进'
      } else if (['approved', 'scheduled'].includes(draft.status) && !draft.postIds?.length) {
        draft.status = 'paused'
        draft.error = '证据发生变化，请重新核实并审核'
        delete draft.approvedAt
        delete draft.approvedRevision
        draft.updatedAt = now
      }
    }
  }
  for (const topic of changed) {
    for (const role of state.roles) {
      if (ids.has(role.id) || topic.scores[role.id]) topic.scores[role.id] = score(role, topic, state.topics)
    }
  }
  return [...changed]
}
