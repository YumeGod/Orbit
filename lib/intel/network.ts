import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import http from 'node:http'
import https from 'node:https'
import ipaddr from 'ipaddr.js'

const MAX_BYTES = 2 * 1024 * 1024
const privateName = /(^|\.)(localhost|local|localdomain|internal|home|intranet|lan|onion|test|invalid|arpa)$/i

/** Resolve once per request and connect to exactly that address, keeping the original TLS name. */
export function publicIP(ip: string) {
  if (!ipaddr.isValid(ip)) return false
  const addr = ipaddr.process(ip)
  return (
    addr.range() === 'unicast' &&
    (addr.kind() === 'ipv4' || ((addr.toByteArray()[0] & 0xe0) === 0x20 && !/^2002:|^2001:0*:/i.test(ip)))
  )
}

export function publicURL(value: string, base?: string) {
  const url = new URL(value, base)
  const host = url.hostname.replace(/^\[|\]$|\.$/g, '')
  if (
    !/^https?:$/.test(url.protocol) ||
    url.port ||
    url.username ||
    url.password ||
    !host ||
    value.length > 4096 ||
    privateName.test(host) ||
    (isIP(host) ? !publicIP(host) : !host.includes('.'))
  ) {
    throw new Error('仅支持公开网站的标准 HTTP 或 HTTPS 链接')
  }
  url.hash = ''
  return url
}

export async function resolvePublic(url: URL, resolve = lookup) {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const answers = await resolve(host, { all: true, verbatim: true })
  if (!answers.length || !answers.every(({ address }) => publicIP(address)))
    throw new Error('已拦截非公网地址')
  return answers.find((a) => a.family === 4) ?? answers[0]
}

export type Download = { url: string; text: string; type: string }

export async function download(input: string): Promise<Download> {
  let url = publicURL(input)
  const signal = AbortSignal.timeout(12_000)
  for (let n = 0; n <= 4; n++) {
    const target = await Promise.race([
      resolvePublic(url),
      new Promise<never>((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('解析信源超时')), { once: true }),
      ),
    ])
    const get = url.protocol === 'https:' ? https.get : http.get
    const data = await new Promise<Download | URL>((resolve, reject) => {
      const req = get(
        url,
        {
          agent: false,
          signal,
          family: target.family,
          lookup: (_host, _opts, cb) => cb(null, target.address, target.family),
          headers: {
            'User-Agent': 'Orbit/1.0 (private RSS and article reader)',
            Accept:
              'text/html, application/rss+xml, application/atom+xml, application/xml, text/plain, */*;q=0.3',
            'Accept-Encoding': 'identity',
          },
        },
        (res) => {
          const status = res.statusCode || 0
          const type = (res.headers['content-type'] || '').toLowerCase()
          if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
            res.destroy()
            try {
              resolve(publicURL(res.headers.location, url.href))
            } catch (e) {
              reject(e)
            }
            return
          }
          if (
            status !== 200 ||
            (type &&
              !/^(?:text\/(?:html|plain|xml)|application\/(?:xml|xhtml\+xml|rss\+xml|atom\+xml|rdf\+xml))(?:;|$)/.test(
                type,
              ))
          ) {
            res.destroy()
            return reject(new Error(status === 200 ? '此链接不是文章或 RSS' : '信源返回 HTTP ' + status))
          }
          let size = 0
          const chunks: Buffer[] = []
          res.on('data', (part: Buffer) => {
            size += part.length
            if (size > MAX_BYTES) {
              reject(new Error('网页超过 2 MB 采集上限'))
              res.destroy()
            } else chunks.push(part)
          })
          res.on('error', reject)
          res.on('end', () => {
            try {
              const bytes = Buffer.concat(chunks)
              const encoding =
                (type + ' ' + bytes.subarray(0, 1024).toString()).match(
                  /(?:charset|encoding)\s*=\s*['"]?([\w-]+)/i,
                )?.[1] || 'utf-8'
              resolve({ url: url.href, text: new TextDecoder(encoding).decode(bytes), type })
            } catch {
              reject(new Error('网页字符编码不受支持'))
            }
          })
        },
      )
      req.on('error', reject)
    })
    if (!(data instanceof URL)) return data
    url = data
  }
  throw new Error('信源重定向次数过多')
}
