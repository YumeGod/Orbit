export { ingest } from './events'
export { score, trial } from './ranking'
export { manual, website, type SourceAdapter } from './extract'
export { tavily, type SearchProvider } from './search'
import type { Source, Role, Services } from '../types'
import { website, digest } from './extract'
import { searchWeb } from './search'

export async function collect(source: Source, role: Role, services: Services) {
  const { items, recommendations } =
    source.type === 'search'
      ? await searchWeb(source, role, services)
      : { items: await website.collect(source), recommendations: [] as string[] }
  const snapshot = items
    .map((i) => digest(JSON.stringify([i.title, i.url, i.text, i.publishedAt, i.trust, i.weight])))
    .sort()
  const hash = digest(JSON.stringify([source.roleIds, snapshot]))
  return { items: source.lastHash === hash ? [] : items, hash, recommendations }
}
