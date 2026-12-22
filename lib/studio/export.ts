import sharp, { type OverlayOptions } from 'sharp'
import JSZip from 'jszip'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Draft, Role, Services, Topic } from '../types'
import { CONTENT, HEIGHT, MARGIN, WIDTH, label, orbitArt, palette, raster, svg } from './art'
import { checks, domain, visualCount } from './checks'

// Find the declared name in an OpenType/TrueType 'name' table. Pango needs
// both the font file and the internal family name, never the upload name.
function familyName(file: Buffer) {
  if (file.length < 28 || !['00010000', '4f54544f'].includes(file.toString('hex', 0, 4)))
    throw Error('字体须为 TTF 或 OTF')
  const count = Math.min(256, file.readUInt16BE(4))
  for (let i = 0; i < count; i++) {
    const record = 12 + i * 16
    if (file.toString('ascii', record, record + 4) !== 'name' || record + 16 > file.length) continue
    const table = file.readUInt32BE(record + 8)
    if (table + 6 > file.length) break
    const names = Math.min(4096, file.readUInt16BE(table + 2))
    const offset = table + file.readUInt16BE(table + 4)
    for (let j = 0; j < names; j++) {
      const row = table + 6 + j * 12
      if (row + 12 > file.length) break
      const platform = file.readUInt16BE(row)
      if (![0, 3].includes(platform) || file.readUInt16BE(row + 6) !== 1) continue
      const length = file.readUInt16BE(row + 8),
        start = offset + file.readUInt16BE(row + 10)
      if (!length || length > 256 || length % 2 || start + length > file.length) continue
      const family = Buffer.from(file.subarray(start, start + length))
        .swap16()
        .toString('utf16le')
        .trim()
      if (family) return family
    }
  }
  throw Error('无法读取字体名称')
}

async function withBrand<T>(
  role: Role,
  services: Services,
  fn: (font: string, fontfile?: string) => Promise<T>,
) {
  if (!/^[a-f\d-]{36}$/i.test(role.font)) return fn(role.font)
  const buffer = await services.readAsset(role.font)
  const family = familyName(buffer)
  const dir = await mkdtemp(join(tmpdir(), 'orbit-font-'))
  const font = join(dir, 'font.' + (buffer[0] === 0 ? 'ttf' : 'otf'))
  try {
    await writeFile(font, buffer, { mode: 0o600 })
    return await fn(family, font)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const number = (n: number) => String(n).padStart(2, '0')

export async function render(role: Role, draft: Draft, index: number, services: Services) {
  const page = draft.slides[index]
  if (!Number.isInteger(index) || !page || index < 0) throw Error('找不到指定图片')
  if (draft.roleId !== role.id) throw Error('稿件与运营角色不匹配')
  const cover = index === 0
  const dark = /深色|暗色|黑底|dark/i.test(role.visual) || (cover && !/浅色|白底|light/i.test(role.visual))
  const p = palette(role.color, dark)
  const h = cover ? 518 : 270
  const picture = page.image
    ? await raster(await services.readAsset(page.image))
        .resize(CONTENT, h, { fit: 'cover' })
        .png()
        .toBuffer()
    : orbitArt([role.id, draft.id, index, role.visual].join(':'), CONTENT, h, p)
  const badge = role.logo
    ? await raster(await services.readAsset(role.logo))
        .resize(56, 56, { fit: 'contain', background: '#00000000' })
        .png()
        .toBuffer()
    : svg(
        56,
        56,
        `<circle cx="28" cy="28" r="23" stroke-width="8" stroke="${p.accent}" fill="none"/><circle cx="46" cy="14" r="8" fill="${p.ink}" stroke="${p.bg}" stroke-width="4"/>`,
      )
  const marks = Array.from(
    { length: draft.slides.length },
    (_, i) =>
      `<rect x="${MARGIN + 50 * i}" y="1253" width="39" height="7" fill="${i === index ? p.accent : p.line}"/>`,
  ).join('')
  const arrow =
    index + 1 < draft.slides.length ? 'M948 1256H1008l-19-19M1008 1256l-19 19' : 'M964 1257l13 13l29-30'
  const ink = svg(
    WIDTH,
    HEIGHT,
    `<path d="M72 149H1008M72 1195H1008" stroke="${p.line}" stroke-width="2"/>${marks}<path d="${arrow}" fill="none" stroke="${p.accent}" stroke-width="4"/>`,
  )
  return withBrand(role, services, async (font, fontfile) => {
    const layers: OverlayOptions[] = [
      { input: ink, top: 0, left: 0 },
      { input: badge, top: 55, left: MARGIN },
      { input: picture, top: cover ? 188 : 878, left: MARGIN },
      await label({
        text: role.name,
        color: p.ink,
        size: 33,
        weight: true,
        left: 146,
        top: 55,
        width: 610,
        height: 56,
        centerY: true,
      }),
      await label({
        text: number(index + 1) + '  /  ' + number(draft.slides.length),
        color: p.faint,
        size: 29,
        left: 780,
        top: 55,
        width: 228,
        height: 56,
        right: true,
        centerY: true,
      }),
      await label({
        text: page.title,
        font,
        fontfile,
        color: cover ? p.ink : p.accent,
        size: cover ? 78 : 72,
        weight: true,
        left: MARGIN,
        top: cover ? 760 : 225,
        width: CONTENT,
        height: cover ? (page.text ? 240 : 390) : 177,
      }),
    ]
    if (page.text.trim())
      layers.push(
        await label({
          text: page.text,
          font,
          fontfile,
          color: cover ? p.faint : p.ink,
          size: cover ? 38 : 54,
          left: MARGIN,
          top: cover ? 1032 : 445,
          width: CONTENT,
          height: cover ? 112 : 390,
        }),
      )
    return sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: p.bg } })
      .composite(layers)
      .jpeg({ quality: 94, chromaSubsampling: '4:4:4' })
      .toBuffer()
  })
}

const escapedMarkdown = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/!\[/g, '!\\[')
    .replace(/\]\(\s*(javascript|file|data):/gi, ']($1&#58;')

function documents(draft: Draft, topics: Topic[]) {
  const sources = [
    ...new Set(topics.flatMap((t) => t.evidence.map((e) => e.url)).filter((url) => domain(url))),
  ]
  const refs = sources.filter((url) => !draft.body.includes(url))
  const copy = [draft.body, draft.tags.join(' ')].filter(Boolean).join('\n\n')
  const md = [
    '# ' + draft.title,
    copy,
    ...(refs.length ? ['## 来源', refs.map((url) => '- ' + url).join('\n')] : []),
  ]
  return {
    markdown: Buffer.from(escapedMarkdown(md.join('\n\n')) + '\n'),
    text: Buffer.from([draft.title, copy, ...refs].join('\n\n').replace(/^#{1,6}\s+/gm, '') + '\n'),
  }
}

export async function pack(
  role: Role,
  draft: Draft,
  topics: Topic[],
  services: Services,
  kind: 'zip' | 'md' | 'txt',
): Promise<Buffer> {
  if (draft.roleId !== role.id || draft.topicIds.some((id) => !topics.some((t) => t.id === id)))
    throw Error('稿件来源不完整')
  const doc = documents(draft, topics)
  if (kind === 'md') return doc.markdown
  if (kind === 'txt') return doc.text
  if (draft.slides.length !== visualCount(draft.format)) throw Error('请补齐所需图片后再打包')
  const zip = new JSZip()
  // Filenames are static so a submitted title can never create a zip path.
  zip.file('article.md', doc.markdown)
  zip.file('article.txt', doc.text)
  zip.file('caption.txt', draft.body)
  zip.file('hashtags.txt', draft.tags.join(' '))
  zip.file('alt-text.txt', draft.slides.map((s, i) => number(i + 1) + '.jpg\n' + s.alt).join('\n\n'))
  zip.file(
    'internal/sources.json',
    JSON.stringify(
      {
        role: role.name,
        draftId: draft.id,
        revision: draft.revision,
        title: draft.title,
        angle: draft.angle,
        citations: draft.citations,
        checks: [...new Set([...draft.checks, ...checks(role, topics, draft, draft.format)])],
        topics: topics.map((t) => ({
          id: t.id,
          title: t.title,
          verification: t.verification,
          conflicts: t.conflicts,
          facts: t.facts,
          evidence: t.evidence.map(({ url, title, origin, trust, publishedAt, fetchedAt, author }) => ({
            url,
            title,
            origin,
            trust,
            publishedAt,
            fetchedAt,
            author,
          })),
        })),
      },
      null,
      2,
    ),
  )
  for (let i = 0; i < draft.slides.length; i++)
    zip.file(number(i + 1) + '.jpg', await render(role, draft, i, services))
  return zip.generateAsync({ type: 'nodebuffer' })
}
