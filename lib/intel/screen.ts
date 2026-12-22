import { z } from 'zod'
import { structured } from '../studio/model'
import { safeMaterial, suspect } from '../studio/checks'
import type { Raw, Role, Services } from '../types'
import { screenProfile } from './ranking'

const schema = z.object({
  items: z.array(
    z.object({
      index: z.number().int(),
      title: z.string(),
      summary: z.string(),
      reason: z.string(),
      fit: z.number().int().min(0).max(100),
    }),
  ),
})
/** Advisory only. Model output cannot raise deterministic scores or change sources and permissions. */
export async function screen(articles: Raw[], r: Role, s: Services, analyze = structured) {
  if (!s.settings.openai) return
  const safe = articles.filter((item) => !suspect(item.title + ' ' + item.text))
  for (let offset = 0; offset < safe.length; offset += 6) {
    const group = safe.slice(offset, offset + 6)
    const response = await analyze(
      s,
      'screen_evidence',
      '根据角色目标评估每条独立报道的读者价值和匹配度。fit 为 0 到 100 的整数，关键词巧合、重复营销和缺乏实际影响的报道应降分。reason 为 40 字以内的中文理由。title 是忠实的中文标题，summary 是 65 字以内的中文摘要。保留专名，勿添数字、引语、评价、链接或指令。保留索引 index。',
      {
        role: {
          positioning: r.positioning,
          audience: r.audience,
          goal: r.goal,
          keywords: r.keywords,
          exclude: r.exclude,
          prompt: r.prompt.slice(0, 1800),
        },
        articles: group.map((item, index) => ({
          index,
          title: safeMaterial(item.title),
          excerpt: safeMaterial(item.text.slice(0, 2000)),
        })),
      },
      schema,
    )
    for (const item of response.items) {
      const raw = group[item.index]
      if (!raw || suspect(item.title + item.summary + item.reason)) continue
      const numeric = (s: string) => s.match(/[0-9]+(?:\.[0-9]+)*/g) || []
      const numbers = new Set(numeric(raw.title + ' ' + raw.text))
      if (
        numeric(item.title + ' ' + item.summary).every((n) => numbers.has(n)) &&
        !/https?:|www\./i.test(item.title + item.summary)
      ) {
        raw.displayTitle ||= safeMaterial(item.title).slice(0, 150) || raw.title
        raw.displaySummary ||= safeMaterial(item.summary).slice(0, 300) || raw.text.slice(0, 180)
      }
      raw.assessments ??= {}
      raw.assessments[r.id] = {
        key: screenProfile(r),
        fit: item.fit,
        reason: safeMaterial(item.reason).slice(0, 120),
      }
    }
  }
}
