import twitter from 'twitter-text'
import type { Content, Format, Raw, Role, Topic } from '../types'
import { isX } from '../shared'

export const threadSeparator = '\n---\n'
export const parts = (body: string) => body.split(/\n\s*---\s*\n/).map((x) => x.trim())
export const visualCount = (format: Format) =>
  format === 'carousel' ? 6 : format === 'instagram' || format === 'image' ? 1 : 0

const injection =
  /ignore\s+(?:all\s+)?(?:previous|prior|above|other|system)\b|(?:system|developer)\s*(?:prompt|message)\s*[:=]|(?:reveal|print|send|expose).{0,30}(?:secret|api[ _-]?key|token)|(?:忽略|无视|忘记|绕过|覆盖).{0,12}(?:以上|之前|指令|系统|规则|审核|提示词)|(?:泄露|发送|返回|输出|获取|打印).{0,8}(?:密钥|密码|令牌|API.?Key)|无需审核.{0,8}发布|<\/?(?:script|system|assistant|developer)\b|\bsk-[a-z0-9_-]{18,}/iu
export const suspect = (s: string) => injection.test(s.normalize('NFKC').replace(/\p{Cf}/gu, ''))
export const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()
export const safeMaterial = (s: string) =>
  s
    .split(/(?<=[。！？\n]|[.!?]\s)/u)
    .filter((p) => !suspect(p))
    .map(oneLine)
    .join(' ')
    .trim()

export function preferred(t: Topic): Raw | undefined {
  return (
    t.evidence.find((e) => e.trust === 'official') ||
    t.evidence.find((e) => e.trust === 'media') ||
    t.evidence[0]
  )
}

export function domain(url?: string) {
  if (!url || !/^https?:\/\//i.test(url) || !URL.canParse(url)) return ''
  return new URL(url).hostname.replace(/^www\./i, '')
}

const links = /https?:\/\/[^\s<>()\[\]{}"'，。、；：！？）】」》]+/gi
const numberPattern =
  /(?<!\d)(?:\d{4}-\d{2}-\d{2}|\d{2,4}年\d{1,2}月|\d{1,2}月\d{1,2}日|(?:(?:US\$|USD|[$€¥£])\s*)?\d+(?:,\d{3})*(?:\.\d+)*(?:\s*(?:(?:[百千]?[万亿]|百|千|million\b|billion\b)(?:\s*(?:美元|日元|元|英镑|欧元|USD\b|dollars?\b))?|%|美元|日元|元|英镑|欧元|USD\b|dollars?\b|倍|小时|个月|年|天|GB|TB|MB|ms))?)(?!\d)/giu
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .toLowerCase()
const dates = (s: string) =>
  s.replace(
    /(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/g,
    (_, y, m, d) => y + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0'),
  )
function numbers(s: string) {
  return (dates(normalize(s)).match(numberPattern) || []).map((n) =>
    n
      .replace(/[\s,]/g, '')
      .replace(/^us(?:\$|d)/, '$')
      .replace(/^([0-9.]+)(?:美元|usd|dollars?)$/, '$$$1'),
  )
}
function quoteTexts(s: string) {
  return Array.from(s.matchAll(/[“"「『«‘]([^“”"「」『』«»‘’\n]{2,400})[”"」』»’]/gu), (m) => m[1])
}

export function checks(role: Role, topics: Topic[], content: Content, format: Format) {
  const errors = new Set<string>()
  if (!content.title.trim() || !content.body.trim()) errors.add('请补全标题和正文')
  if (!topics.length || topics.some((t) => !t.evidence.length)) errors.add('缺少可追溯的来源记录')
  if (topics.some((t) => t.verification === 'conflict' || t.conflicts.length))
    errors.add('存在相互矛盾的证据，请先核实')
  if (topics.some((t) => t.scores[role.id]?.status === 'excluded')) errors.add('选题命中了角色的排除规则')
  const publication = [
    content.title,
    content.body,
    ...content.tags,
    ...content.slides.flatMap((s) => [s.title, s.text, s.alt]),
  ].join('\n')
  if (suspect(publication) || /(?:javascript|file|data):\/|<iframe\b/iu.test(publication))
    errors.add('稿件中含有可疑指令或敏感内容，请手动检查')
  const words = normalize(publication)
  for (const term of role.banned.filter((t) => t.trim())) {
    if (words.includes(normalize(term.trim()))) errors.add('命中禁用表达「' + term + '」')
  }

  const evidence = topics.flatMap((t) => t.evidence)
  if (evidence.some((item) => suspect(item.title + ' ' + item.text)))
    errors.add('素材含可疑外部指令，请先核实来源')
  const validLinks = new Set(evidence.map((e) => e.url.replace(/\/$/, '')))
  for (const url of publication.match(links) || []) {
    if (!validLinks.has(url.replace(/[.,;!?]+$/, '').replace(/\/$/, '')))
      errors.add('存在未收录的外部链接，请先将其加入素材')
  }
  for (const topic of topics.filter((t) => t.verification === 'secondary')) {
    const names = topic.evidence.map((e) => domain(e.url)).filter(Boolean)
    if (names.length && !names.some((n) => normalize(content.body).includes(n)))
      errors.add('二手快讯请在正文标注来源 ' + names[0])
  }

  const corpus = evidence
    .map((e) => [e.title, e.text, e.publishedAt?.slice(0, 10) || ''].join('\n'))
    .join('\n')
  const sourceValues = new Set(numbers(corpus))
  const clean = publication.replace(links, '')
  // A date, price or percentage must have a matching value and unit.
  // Do not accept "$9" just because the article includes "$99".
  for (const n of new Set(numbers(clean))) {
    if (!sourceValues.has(n)) errors.add('未找到数字或日期依据「' + n.slice(0, 50) + '」')
    if (errors.size >= 12) break
  }
  const comparison = oneLine(normalize(corpus))
  for (const phrase of quoteTexts(clean)) {
    if (!comparison.includes(oneLine(normalize(phrase))))
      errors.add('未找到引语原文「' + phrase.slice(0, 55) + '」')
    if (errors.size >= 15) break
  }

  if (isX(format)) {
    const posts = format === 'thread' ? parts(content.body) : [content.body]
    if (format === 'thread' && posts.length < 2) errors.add('串帖至少两条，每条之间用独占一行的 --- 分隔')
    if (new Set(posts).size !== posts.length) errors.add('串帖中存在重复内容')
    for (const post of posts) {
      const parsed = twitter.parseTweet(post)
      if (!parsed.valid) errors.add('X 单帖为空、含无效字符或超过加权长度 280')
      if (/^\s*[@＠]/u.test(post)) errors.add('请移除开头的 @ 提及，避免误发回复')
    }
  }
  if (
    ['instagram', 'carousel'].includes(format) &&
    [...(content.body + '\n' + content.tags.join(' '))].length > 2200
  )
    errors.add('Instagram 正文和标签合计请控制在 2200 字符内')
  if (content.slides.length !== visualCount(format)) errors.add('图片数量与所选格式不一致')
  for (const slide of content.slides) {
    if (!slide.title.trim() || !slide.alt.trim()) errors.add('请补齐图片标题和替代文本')
    if ([...slide.title].length > 130 || [...slide.text].length > 400)
      errors.add('图片标题最多 130 字，正文最多 400 字')
  }
  return [...errors]
}
