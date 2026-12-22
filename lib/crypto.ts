import {
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
  timingSafeEqual,
  scrypt,
} from 'node:crypto'
import { promisify } from 'node:util'
const derive = promisify(scrypt)
export const hash = (v: string) => createHash('sha256').update(v).digest('hex')
export function seal(data: unknown) {
  const key = process.env.ORBIT_KEY
  if (!key || key.length < 32) throw Error('请设置 ORBIT_KEY')
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', Buffer.from(hash(key), 'hex'), iv)
  return Buffer.concat([
    iv,
    cipher.update(JSON.stringify(data), 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64')
}
export function unseal<T>(v: string): T {
  const b = Buffer.from(v, 'base64'),
    cipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(hash(process.env.ORBIT_KEY || ''), 'hex'),
      b.subarray(0, 12),
    )
  cipher.setAuthTag(b.subarray(-16))
  return JSON.parse(Buffer.concat([cipher.update(b.subarray(12, -16)), cipher.final()]).toString())
}
export async function passwordHash(p: string, salt = randomBytes(16).toString('hex')) {
  if (!p || p.length < 10 || p.length > 256) throw Error('密码应为 10–256 个字符')
  return salt + '.' + ((await derive(p, salt, 64)) as Buffer).toString('hex')
}
export async function verifyPass(p: string, v: string) {
  if (!v || !p || p.length < 10 || p.length > 256) return false
  return timingSafeEqual(Buffer.from(await passwordHash(p, v.split('.')[0])), Buffer.from(v))
}
