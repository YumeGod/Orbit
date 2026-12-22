import { createHash } from 'node:crypto'
import { load, type CheerioAPI } from 'cheerio'
import { Readability } from '@mozilla/readability'
import { JSDOM } from 'jsdom'
import Parser from 'rss-parser'
import { publicURL, download, type Download } from './network'
import type { Raw, Source } from '../types'

export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export const clean = (s?: string) =>
  (s || '').replace(/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\ufeff\s]+/gu, ' ').trim()

export function canonical(value: string, base?: string) {
  try {
    const u = publicURL(value, base)
    for (const key of [...u.searchParams.keys()])
      if (/^(utm_|gclid|fbclid|mc_cid|mc_eid)/i.test(key)) u.searchParams.delete(key)
    u.searchParams.sort()
    return u.href.replace(/\/$/, '')
  } catch {
    return ''
  }
}

function host(url: string) {
  // Only scoped to these publishers' own redirects. Never trust arbitrary sibling subdomains.
  return new URL(url).hostname.replace(/^www\./, '').replace(/^github\.blog$/, 'blog.github.com')
}

const fetches = new Map<string, Promise<Download>>()
export const readOnce = (url: string) => {
  const key = publicURL(url).href
  const pending = fetches.get(key)
  if (pending) return pending
  const next = download(key).finally(() => fetches.delete(key))
  fetches.set(key, next)
  return next
}

function provenance(url: string, source?: Source) {
  const sameDomain =
    source &&
    source.type !== 'search' &&
    host(url) === host(source.url) &&
    (new URL(source.url).protocol === 'http:' || new URL(url).protocol === 'https:')
  return {
    sourceId: source?.id,
    weight: source?.weight ?? 70,
    fetchedAt: new Date().toISOString(),
    trust: sameDomain ? source.trust : ('unknown' as const),
  }
}

function iso(value?: string) {
  if (!value) return
  const date = Date.parse(value)
  if (Number.isFinite(date) && date > 0 && date <= Date.now() + 86400000) return new Date(date).toISOString()
}

function published($: CheerioAPI, url: string) {
  const meta = $(
    'meta[property="article:published_time"],meta[name="date"],meta[itemprop="datePublished"],meta[name="pubdate"]',
  ).first()
  return (
    iso(clean($('.release-metadata').text()).match(/Release date:\s*([A-Za-z]+ \d{1,2}, \d{4})/i)?.[1]) ??
    iso(meta.attr('content')) ??
    iso($('time[datetime]').first().attr('datetime')) ??
    iso(
      $('script[type="application/ld+json"]')
        .text()
        .match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1],
    ) ??
    iso(url.match(/\/(20\d\d[\/-]\d\d[\/-]\d\d)(?!\d)/)?.[1].replaceAll('/', '-'))
  )
}

function strip($: CheerioAPI) {
  $(
    "script,style,link,svg,noscript,iframe,form,template,nav,footer,object,embed,img,video,source,canvas,[hidden],[aria-hidden=true],.setting-dropdown,.release-downloads,[style*='display:none'],[style*='display: none']",
  ).remove()
  $('p,br,h1,h2,h3,h4,h5,li,div,tr,td').each((_, el) => {
    $(el).after(' ')
  })
}

function originLink($: CheerioAPI, base: string) {
  const original =
    $('link[rel=canonical]').attr('href') ??
    $('a[href]')
      .filter((_, e) => /announcement|original report|original post|来源|原文|转载自|首发/i.test($(e).text()))
      .first()
      .attr('href')
  return (original && canonical(original, base)) || undefined
}

export function article(page: Download, source?: Source): Raw {
  const url = canonical(page.url)
  const props = provenance(url, source)
  if (page.type.startsWith('text/plain'))
    return {
      url,
      text: clean(page.text).slice(0, 24000),
      title: clean(page.text.split('\n')[0]).slice(0, 150) || host(url),
      ...props,
    }
  const $ = load(page.text)
  const publishedAt = published($, url)
  const origin = originLink($, url)
  const author = clean($('meta[name=author]').attr('content')).slice(0, 100)
  strip($)
  const title = clean(
    $('h1').first().text() || $('meta[property="og:title"]').attr('content') || $('title').text(),
  ).slice(0, 210)
  const selected = source?.selector
    ? $(source.selector, $.root())
    : $('article,main,[role=main],.post-content').first()
  if (source?.selector && !selected.length) throw new Error('页面区域没有匹配内容，请检查 CSS 选择器')
  let body = clean(selected.text())
  if (!source?.selector) {
    // No external requests, JavaScript or page-defined CSS in the reading context.
    try {
      const dom = new JSDOM($.html(), { url })
      try {
        const parsed = new Readability(dom.window.document, {
          charThreshold: 130,
          maxElemsToParse: 25000,
        }).parse()
        if (parsed?.textContent && parsed.textContent.length > 80) body = clean(parsed.textContent)
      } finally {
        dom.window.close()
      }
    } catch {
      /* fall back to the semantic page container */
    }
    if (!body) body = clean($('body').text())
  }
  if (body.length < 10) throw new Error('页面未提供可读正文')
  body = body.replace(/^.{0,110}?\d+ minutes? read /, '')
  return {
    url,
    title: title || body.slice(0, 80),
    publishedAt,
    text: body.slice(0, 24000),
    author,
    origin,
    ...props,
  }
}

export async function manual(input: string, title?: string): Promise<Raw> {
  const value = input.trim()
  if (!value) throw new Error('请填写文章链接或素材')
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/\s/.test(value)) {
    const page = await readOnce(value)
    // Preserve deep links to individual sections of a release instead of treating
    // the entire page as evidence for one item.
    const anchor = new URL(value).hash
    const section = anchor
      ? releaseSections(page, load(page.text)).find((r) => new URL(r.url).hash === anchor)
      : undefined
    const raw = section || article(page)
    if (title?.trim()) raw.title = clean(title).slice(0, 210)
    return raw
  }
  if (value.length > 100_000) throw new Error('单份资料最多 10 万字符')
  const text = clean(value)
  return {
    url: '',
    title: clean(title || value.split(/[\r\n。！？]/)[0]).slice(0, 145) || text.slice(0, 65),
    text,
    trust: 'media',
    weight: 70,
    fetchedAt: new Date().toISOString(),
  }
}

const parser = new Parser<{}, { 'content:encoded'?: string }>({ timeout: 5000 })

const allowed = (url: string, source: Source) =>
  !!url && (!source.path || new URL(url).pathname.startsWith(source.path))
const feedLike = (page: Download) => /<(rss|feed|rdf:RDF)[\s>]/i.test(page.text.slice(0, 3500))

export async function feedItems(page: Download, source: Source): Promise<Raw[]> {
  if (/<!ENTITY/i.test(page.text)) throw new Error('不支持包含实体声明的 XML')
  if (host(page.url) !== host(source.url)) source = { ...source, trust: 'unknown' }
  const feed = await parser.parseString(page.text)
  const items: Raw[] = []
  for (const i of feed.items.slice(0, 48)) {
    const url = canonical(i.link || i.guid || '', page.url)
    if ((!i.link && !i.guid) || !allowed(url, source)) continue
    const $ = load(i['content:encoded'] || i.content || i.summary || '')
    const origin = originLink($, url)
    strip($)
    const text = clean($('body').text())
      .replace(/The post .+ appeared first on [^.]+\.$/i, '')
      .trim()
      .slice(0, 24000)
    const title = clean(i.title || text.slice(0, 90)).slice(0, 210)
    if (!title) continue
    items.push({
      url,
      text,
      title,
      author: clean(i.creator).slice(0, 120),
      publishedAt: iso(i.isoDate || i.pubDate),
      origin,
      ...provenance(url, source),
    })
  }
  // Short teaser feeds benefit from full article extraction. Avoid re-reading full-text feeds.
  const short = items.filter((i) => i.text.length < 220 && host(i.url) === host(page.url)).slice(0, 6)
  await Promise.all(
    short.map(async (i) => {
      try {
        const content = article(await readOnce(i.url), { ...source, selector: '' })
        if (content.text.length > i.text.length)
          Object.assign(i, content, { title: i.title, publishedAt: i.publishedAt || content.publishedAt })
      } catch {
        /* retain feed excerpt and source URL */
      }
    }),
  )
  return items
}

function releaseSections(page: Download, $: CheerioAPI, source?: Source) {
  if (!$('.release-metadata').length || !$('main h3[id]').length) return []
  const publishedAt = published($, page.url)
  strip($)
  const items: Raw[] = []
  $('main h3[id]')
    .slice(0, 32)
    .each((_, el) => {
      const title = clean($(el).text()).slice(0, 210)
      const section = load(
        $(el)
          .nextUntil('h3,h2,h1,hr')
          .toArray()
          .map((e) => $.html(e))
          .join(' '),
      )
      const text = clean(
        section('p,li')
          .toArray()
          .map((e) => section(e).text())
          .join(' '),
      )
        .replace(/^Settings?:[ ,]*/i, '')
        .replace(/Contributions to [a-z]+: @.*$/i, '')
        .trim()
        .slice(0, 10000)
      const origin = originLink(section, page.url)
      if (title && text.length > 45 && !/^Contributions to /i.test(text))
        items.push({
          url: canonical(page.url) + '#' + encodeURIComponent($(el).attr('id')!),
          title,
          text,
          origin,
          publishedAt,
          ...provenance(page.url, source),
        })
    })
  return items
}

export interface SourceAdapter {
  collect(source: Source): Promise<Raw[]>
}
export const website: SourceAdapter = {
  async collect(source) {
    const page = await readOnce(source.url)
    if (feedLike(page)) return feedItems(page, source)
    if (page.type.startsWith('text/plain')) return [article(page, source)]
    const $ = load(page.text)
    if (!source.selector) {
      const sections = $('.release-metadata').length ? releaseSections(page, load(page.text), source) : []
      if (sections.length) return sections.filter((i) => allowed(i.url, source))
      const feed = $(
        'link[rel~="alternate"][type*="rss"],link[rel~="alternate"][type*="atom"],a[href$="/feed/"],a[href$=".rss"]',
      )
        .first()
        .attr('href')
      const url = feed && canonical(feed, page.url)
      if (url && host(url) === host(page.url) && host(page.url) === host(source.url)) {
        try {
          const rss = await readOnce(url)
          if (feedLike(rss)) {
            const items = await feedItems(rss, source)
            if (items.length) return items
          }
        } catch {
          /* a broken alternate URL must not prevent page monitoring */
        }
      }
    }
    if (source.type === 'rss') throw new Error('未识别到有效 RSS 或 Atom，试试网站模式')
    if (
      !source.selector &&
      host(page.url) === host(source.url) &&
      ($('article').length !== 1 || source.path) &&
      !$('meta[property="og:type"][content="article"]').length
    ) {
      const links = source.path
        ? $('a[href]')
        : $(
            'article h2 a, article h3 a, main h2 a, main h3 a, main a[href*=update],main a[href*=blog],main a[href*=news],main a[href*=changelog],main a[href*=post],main a[href*=release]',
          )
      const urls = [
        ...new Set(
          links
            .toArray()
            .map((a) => canonical($(a).attr('href') || '', page.url))
            .filter((u) => allowed(u, source) && host(u) === host(page.url) && u !== canonical(page.url)),
        ),
      ].slice(0, 6)
      if (urls.length) {
        const pages = await Promise.allSettled(urls.map(async (u) => article(await readOnce(u), source)))
        const items = pages.flatMap((r) =>
          r.status === 'fulfilled' && allowed(r.value.url, source) ? [r.value] : [],
        )
        if (items.length) return items
        throw new Error('找到了列表链接，但未能提取文章正文')
      }
    }
    if (!allowed(page.url, source)) throw new Error('页面及其文章均不匹配路径规则')
    return [article(page, source)]
  },
}
