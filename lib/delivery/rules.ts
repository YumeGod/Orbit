import twitter from 'twitter-text'
import type { Draft, Role, State, Topic } from '../types'
import { limits } from './schedule'

export function threadParts(draft: Pick<Draft, 'format' | 'body'>) {
  return (draft.format === 'thread' ? draft.body.split(/\r?\n[ \t]*---[ \t]*\r?\n/) : [draft.body]).map(
    (part) => part.trim(),
  )
}

// Use the most conservative tier when the parser doesn't recognize a new TLD.
export function publishCost(draft: Draft) {
  return (
    threadParts(draft).reduce(
      (sum, text) => sum + (twitter.extractUrls(text).length || /https?:\/\/|www\./i.test(text) ? 200 : 15),
      0,
    ) / 1000
  )
}

function normalized(body: string) {
  return body
    .normalize('NFKC')
    .toLowerCase()
    .replace(/https?:\/\/[^\s]+/gu, ' ')
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}]+/gu, '')
}

// Character trigrams also work on Chinese and Japanese text without a tokenizer.
export function similarText(left: string, right: string) {
  const a = normalized(left)
  const b = normalized(right)
  if (!a || !b) return left.trim() === right.trim()
  if (a === b) return true
  if (Math.min(a.length, b.length) < 8) return false
  const grams = new Map<string, number>()
  for (let pos = 2; pos < a.length; pos++) {
    const gram = a.slice(pos - 2, pos + 1)
    grams.set(gram, (grams.get(gram) ?? 0) + 1)
  }
  let overlap = 0
  for (let pos = 2; pos < b.length; pos++) {
    const gram = b.slice(pos - 2, pos + 1)
    const count = grams.get(gram) ?? 0
    if (count) {
      overlap++
      grams.set(gram, count - 1)
    }
  }
  return (
    (2 * overlap) / (a.length + b.length - 4) >= 0.8 ||
    (Math.min(a.length, b.length) >= 32 && overlap / (Math.min(a.length, b.length) - 2) >= 0.95)
  )
}

function chasingTrend(text: string) {
  return /(?:\b(?:x|twitter)\.com\/(?:i\/trends?|explore|hashtag\/)|(?:推特|X)\s*(?:的)?(?:热搜|热门话题|趋势榜|トレンド)|\btrending (?:topics? )?on (?:x|twitter)\b|\b(?:x|twitter) trends?\b)/iu.test(
    text,
  )
}

export function validateX(draft: Draft) {
  if (!['short', 'thread', 'image'].includes(draft.format)) return ['此格式仅支持导出']
  const errors = new Set<string>()
  const parts = threadParts(draft)
  if (draft.format === 'thread' && parts.length < 2) errors.add('串帖请用单独一行 --- 分隔')
  for (const [index, text] of parts.entries()) {
    if (!text || !twitter.parseTweet(text).valid)
      errors.add(`第 ${index + 1} 条为空、包含无效字符或超过 X 字数上限`)
    if (twitter.extractMentions(text).length) errors.add('不支持自动提及或回复其他用户')
    if (twitter.extractCashtags(text).length > 1) errors.add('每条帖子最多可包含一个股票代码标签')
    if (chasingTrend(text)) errors.add('禁止自动追逐 X 热门话题')
    if (parts.slice(0, index).some((prev) => similarText(prev, text))) errors.add('串帖中含高度重复的内容')
  }
  return [...errors]
}

function evidenceErrors(topic: Topic, role: Role, draft: Draft, state: State) {
  const errors = []
  if (topic.conflicts.length || topic.verification === 'conflict') errors.push('来源存在冲突，请重新核实')
  if (topic.verification === 'unverified' || !topic.evidence.length) errors.push('缺少可靠来源')
  const score = topic.scores[role.id]
  if (!score || score.status === 'excluded') errors.push('选题不符合当前角色的规则')
  const checkedAt = draft.approvedAt ?? draft.createdAt
  if (Date.parse(topic.updatedAt) > Date.parse(checkedAt)) errors.push('审核后来源已发生变化，请重新核实')
  if (draft.auto) {
    if (
      topic.verification !== 'verified' ||
      !topic.evidence.some((e) => e.trust === 'official' && /^https?:\/\//i.test(e.url))
    ) {
      errors.push('非官方一手信息须人工审核')
    }
    if (score?.status !== 'priority' || !(score.value >= 85)) errors.push('自动发布仅适用于优先选题')
  }
  if (
    topic.evidence.some((raw) => {
      const source = state.sources.find((s) => s.id === raw.sourceId)
      return chasingTrend(raw.url) || chasingTrend(source?.query ?? '') || chasingTrend(raw.title)
    })
  )
    errors.push('禁止自动追逐 X 热门话题')
  return errors
}

/** Re-run against fresh persisted state under a send lock, also before each part of a thread. */
export function rules(role: Role, draft: Draft, state: State, now = new Date()): string[] {
  const errors = validateX(draft)
  if (state.settings.paused !== false) errors.push('全局发布已暂停')
  if (!role.active || role.id !== draft.roleId) errors.push('角色未运行或角色不匹配')
  if (role.mode === 'create' || !role.channels.includes(draft.format)) errors.push('该角色未允许此渠道发布')
  if (!['approved', 'scheduled', 'sending'].includes(draft.status) || draft.publishedAt)
    errors.push('稿件不可发布')
  if (
    (draft.status === 'scheduled' && !draft.scheduledAt) ||
    (draft.scheduledAt && !(Date.parse(draft.scheduledAt) <= now.valueOf()))
  )
    errors.push('尚未到排期时间')
  if (draft.approvedRevision !== draft.revision) errors.push('稿件版本与审核记录不一致')
  if (draft.auto) {
    if (role.mode !== 'auto' || !role.automatedLabel)
      errors.push('请先开启自动发布并确认自动化标签和管理者关联')
  } else if (!draft.approvedAt || !(Date.parse(draft.approvedAt) <= now.valueOf())) {
    errors.push('缺少人工审核记录')
  }
  if (draft.checks.length) errors.push(...draft.checks)
  if (
    role.banned.some((word) => word.trim() && draft.body.toLowerCase().includes(word.trim().toLowerCase()))
  ) {
    errors.push('稿件含禁用表达')
  }
  if (!draft.topicIds.length) errors.push('稿件没有关联选题')
  for (const id of draft.topicIds) {
    const topic = state.topics.find((t) => t.id === id)
    if (topic) errors.push(...evidenceErrors(topic, role, draft, state))
    else errors.push('关联选题不存在')
  }
  const other = state.drafts.filter((d) => d.id !== draft.id)
  errors.push(...limits(role, other, now))
  const parts = threadParts(draft)
  for (const previous of other) {
    if (!['published', 'sending', 'uncertain'].includes(previous.status) && !previous.postIds?.length)
      continue
    if (
      similarText(draft.body, previous.body) ||
      threadParts(previous).some((a) => parts.some((b) => similarText(a, b)))
    ) {
      errors.push('与已发布、发送中或待核对的稿件高度重复')
      break
    }
  }
  return [...new Set(errors)]
}
