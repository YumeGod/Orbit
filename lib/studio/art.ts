import sharp, { type OverlayOptions } from 'sharp'
import { createHash } from 'node:crypto'

export const WIDTH = 1080
export const HEIGHT = 1350
export const MARGIN = 72
export const CONTENT = WIDTH - MARGIN * 2

export function palette(color: string, dark: boolean) {
  const rgb = /^#[0-9a-f]{6}$/i.test(color) ? color : '#5368ec'
  const mix = (target: number, amount: number) =>
    '#' +
    rgb
      .slice(1)
      .match(/../g)!
      .map((chunk) =>
        Math.round(parseInt(chunk, 16) * (1 - amount) + amount * target)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  return {
    base: rgb,
    bg: dark ? mix(12, 0.91) : mix(255, 0.945),
    ink: dark ? '#f8f9fd' : '#13161f',
    accent: dark ? mix(255, 0.45) : mix(0, 0.42),
    faint: dark ? '#adb2c3' : '#5f6471',
    line: dark ? '#424859' : '#c7cad4',
  }
}

export function svg(w: number, h: number, content: string) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${content}</svg>`,
  )
}

// This procedural illustration is deterministic, so previews, re-downloads and
// publication requests use identical artwork without paying for another image.
export function orbitArt(seed: string, w: number, h: number, p: ReturnType<typeof palette>) {
  const hash = createHash('sha256').update(seed).digest()
  const turn = (hash[0] / 255) * 80 - 40
  const streams = Array.from({ length: 66 }, (_, i) => {
    const t = i / 65
    const r = (t + hash[1] / 128) * Math.PI
    const x = Math.round(Math.cos(r) * w * 0.16)
    const y = Math.round(Math.sin(r) * h * 0.27)
    const rx = Math.round(w * (0.38 + 0.04 * Math.cos(r)))
    const ry = Math.round(h * (0.29 + 0.19 * Math.sin(r)))
    const a = Math.round(turn + 155 * t)
    return `<ellipse rx="${rx}" ry="${ry}" transform="translate(${x},${y}) rotate(${a})" fill="none" stroke="url(#strand)" stroke-width="${1 + t * 2}"/>`
  }).join('')
  const x = Math.round(w * (0.18 + hash[2] / 400))
  const y = Math.round(h * (0.22 + hash[3] / 520))
  const radius = Math.min(w, h) * 0.155
  return svg(
    w,
    h,
    `<defs>
    <radialGradient id="field" cx="66%" cy="65%" r="80%">
      <stop offset="0" stop-color="${p.base}"/><stop offset=".74" stop-color="#11152c"/><stop offset="1" stop-color="#090e1a"/>
    </radialGradient>
    <linearGradient id="strand" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#faf7e6"/><stop offset=".25" stop-color="${p.base}"/>
      <stop offset=".58" stop-color="#c8ffff" stop-opacity=".88"/>
      <stop offset=".8" stop-color="${p.base}" stop-opacity=".14"/><stop offset="1" stop-color="#fff"/>
    </linearGradient>
    <radialGradient id="dot" cx="36%" cy="26%" r="78%">
      <stop stop-color="#ffffff"/><stop offset=".3" stop-color="#b4e4fe"/>
      <stop offset=".65" stop-color="${p.base}"/><stop offset=".9" stop-color="#071025"/><stop offset="1" stop-color="#64708e"/>
    </radialGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#field)"/>
  <g transform="translate(${w / 2} ${h / 2})">${streams}</g>
  <circle cx="${x}" cy="${y}" r="${radius}" fill="url(#dot)"/>`,
  )
}

// Restrict uploaded images to inert, bounded raster inputs, including when
// the producer returned an unexpected MIME type or a corrupted file.
export function raster(bytes: Buffer) {
  const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
  const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  if ((!png && !jpeg && !webp) || bytes.length > 20 * 1024 * 1024) {
    throw new Error('配图须为 20 MB 以内的 PNG、JPEG 或 WebP 图片')
  }
  return sharp(bytes, { limitInputPixels: 32_000_000, failOn: 'error' }).rotate()
}

const escaped = (s: string) => s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'))
const fallback = process.platform === 'darwin' ? 'PingFang SC' : 'Noto Sans CJK SC'

type TextBox = {
  text: string
  font?: string
  size: number
  weight?: boolean
  color: string
  left: number
  top: number
  width: number
  height: number
  right?: boolean
  centerY?: boolean
  fontfile?: string
}

export async function label(b: TextBox): Promise<OverlayOptions> {
  const text = b.text
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\uFFFE\uFFFF]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (Array.from(text).length > 1000) throw new Error('单页文字太长，请在导出前缩短内容')
  const font = (b.font || '')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .trim()
    .slice(0, 64)
  // Pango measures actual glyphs, including wide CJK punctuation. A smaller
  // font is tried until the full line fits. No part of the text gets cropped.
  for (let size = b.size; size >= 15; size = Math.floor(size * 0.92)) {
    const { data, info } = await sharp({
      text: {
        text: `<span foreground="${b.color}">${escaped(text || '—')}</span>`,
        font: `${font || fallback}${b.weight ? ' Bold' : ''} ${size}`,
        ...(b.fontfile ? { fontfile: b.fontfile } : {}),
        width: b.width - 6,
        rgba: true,
        wrap: 'word-char',
        spacing: Math.round(size * 0.14),
      },
    })
      .png()
      .toBuffer({ resolveWithObject: true })
    if (info.width <= b.width && info.height <= b.height)
      return {
        input: data,
        left: b.left + (b.right ? b.width - info.width : 0),
        top: b.top + (b.centerY ? Math.floor((b.height - info.height) / 2) : 0),
      }
  }
  throw new Error('整页文字超出可读范围，请缩短标题或正文')
}
