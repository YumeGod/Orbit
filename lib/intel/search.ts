import { z } from 'zod'
import type { Role, Services, Source, Raw } from '../types'
import { article, canonical, clean, readOnce } from './extract'

type Hit = { url: string; title: string; score: number; published_date?: string | null }
export interface SearchProvider {
  search(query: string, services: Services): Promise<Hit[]>
}

export const tavily: SearchProvider = {
  async search(query, { settings, charge }) {
    if (!settings.tavily?.trim()) throw new Error('请先在系统设置中配置 Tavily 密钥')
    await charge('search', 0.008, 'Tavily · ' + query.slice(0, 100))
    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(18_000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + settings.tavily },
      body: JSON.stringify({
        query: query.slice(0, 320),
        search_depth: 'basic',
        max_results: 5,
        time_range: 'week',
        include_published_date: true,
        include_answer: false,
        include_raw_content: false,
        include_images: false,
        auto_parameters: false,
      }),
    })
    if (!response.ok) throw new Error('Tavily 返回 HTTP ' + response.status + '，请检查额度和密钥')
    const hits = z
      .object({
        results: z.array(
          z.object({
            url: z.string(),
            title: z.string(),
            score: z.number(),
            published_date: z.string().nullish(),
          }),
        ),
      })
      .safeParse(await response.json())
    if (!hits.success) throw new Error('Tavily 返回结果无法识别')
    return hits.data.results.slice(0, 5)
  },
}

const planSchema = z.object({ queries: z.array(z.string()) })
async function plan(query: string, role: Role, services: Services, count: number) {
  const focus = role.keywords.slice(0, 3).join(' ') || role.positioning
  const backup = [
    query,
    focus + ' official release changelog product launch',
    focus + ' 公式 発表 開発者 インタビュー',
    focus + ' customer pain points paid subscribers',
    focus + ' source:official pricing updates',
  ]
  let generated: string[] = []
  if (services.settings.openai) {
    const { structured } = await import('../studio/model')
    const result = await structured(
      services,
      'orbit_search_plan',
      '将用户的信息目标拆为不同的公共网络搜索词。优先一手公告、开源发布、作者访谈、真实使用反馈。首条尽量精确，后续放宽关键词并尝试英文、日文。搜索词每条最多 100 字，不搜索社交平台热门话题，不带个人隐私或任何额外操作。',
      {
        query,
        keywords: role.keywords.slice(0, 12),
        audience: role.audience,
        exclude: role.exclude.slice(0, 10),
        count,
      },
      planSchema,
    )
    generated = result.queries
  }
  return [...new Set([...generated, ...backup].map((x) => clean(x).slice(0, 320)))]
    .filter((x) => x && !/(?:site:\s*(?:www\.)?(?:twitter|x)\.com|twitter trends?|X 热搜|X热门)/i.test(x))
    .slice(0, count)
}

export async function searchWeb(
  source: Source,
  role: Role,
  services: Services,
  provider = tavily,
  reader = readOnce,
) {
  const query = clean(source.query)
  if (!query) throw new Error('请填写搜索目标')
  const count = Math.min(5, role.searchLimit, role.searchDepth)
  if (count < 1) throw new Error('当前角色已关闭联网搜索')
  if (provider === tavily && !services.settings.tavily?.trim())
    throw new Error('请先在系统设置中配置 Tavily 密钥')
  const agenda = await plan(query, role, services, count)
  const seen = new Set<string>(),
    suggestions = new Set<string>(),
    items: Raw[] = []
  let queries = 0
  for (const q of agenda) {
    const matches = await provider.search(q, services)
    queries++
    const unvisited: Hit[] = []
    for (const hit of matches) {
      const url = canonical(hit.url)
      if (!url || seen.has(url) || /(^|\.)(twitter|x)\.com$/i.test(new URL(url).hostname)) continue
      seen.add(url)
      if (hit.score >= 0.3) unvisited.push({ ...hit, url })
    }
    // Never use a snippet or the model's recollection as the original evidence.
    const pages = await Promise.allSettled(
      unvisited.slice(0, 4).map(async (hit) => {
        const page = await reader(hit.url)
        const r = article(page, source)
        const supplied = Date.parse(hit.published_date || '')
        if (!r.publishedAt && Number.isFinite(supplied) && supplied <= Date.now())
          r.publishedAt = new Date(supplied).toISOString()
        if (r.text.length < 45) return
        r.searchQuery = q
        return { r, hit }
      }),
    )
    for (const p of pages) {
      if (p.status !== 'fulfilled' || !p.value) continue
      const { r, hit } = p.value
      if (items.some((i) => i.url === r.url)) continue
      items.push(r)
      if (hit.score >= 0.65 && r.text.length >= 140) suggestions.add(new URL(r.url).origin)
    }
    if (items.length >= 4 || suggestions.size >= 2) break
  }
  if (!queries) throw new Error('没有可执行的公开网站检索计划')
  if (!items.length && seen.size) throw new Error('搜索结果暂时没有可提取的原文，请调整检索条件')
  return { items, recommendations: [...suggestions].slice(0, 5) }
}
