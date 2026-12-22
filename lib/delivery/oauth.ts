import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { Services } from '../types'

export type XConfig = { clientId: string; clientSecret?: string; redirectUri: string }
export type XToken = {
  accessToken: string
  refreshToken?: string
  expiresAt: number // Unix ms
  userId: string
  username: string
}
export type Charge = Services['charge']

const scopes = 'tweet.read tweet.write users.read media offline.access'
export const xId = z.string().regex(/^[1-9]\d{0,19}$/)

function checkConfig({ clientId, redirectUri }: XConfig) {
  if (!clientId?.trim()) throw new Error('请先配置 X 客户端 ID')
  const url = URL.parse(redirectUri)
  if (
    !url ||
    url.hash ||
    url.username ||
    url.password ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  ) {
    throw new Error('X 回调地址需使用 HTTPS 或本机回环地址')
  }
}

// Keep verifier server-side. The callback must atomically consume state for this session + role.
export function oauthStart(config: XConfig) {
  checkConfig(config)
  const verifier = randomBytes(48).toString('base64url')
  const state = randomBytes(32).toString('base64url')
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: scopes,
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  })
  const url = 'https://x.com/i/oauth2/authorize?' + params.toString().replaceAll('+', '%20')
  return { url, state, verifier }
}

export class XHttpError extends Error {
  constructor(public readonly status: number) {
    const hint =
      status === 401
        ? '，请重新授权'
        : status === 403
          ? '，请核对应用权限及账号状态'
          : status === 429
            ? '，已达到速率上限'
            : ''
    super(`X 接口返回 ${status}${hint}`)
  }
}

// Never include request, raw response, credentials or endpoint parameters in logs.
export async function xRequest(path: string, options: RequestInit): Promise<unknown> {
  let response: Response
  try {
    response = await fetch('https://api.x.com/2/' + path, {
      ...options,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new Error('连接 X 失败或响应超时')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new XHttpError(response.status)
  }
  if (path === 'oauth2/revoke') {
    await response.body?.cancel().catch(() => {})
    return
  }
  try {
    return await response.json()
  } catch {
    throw new Error('无法识别 X 的响应')
  }
}

export function bearer(token: Pick<XToken, 'accessToken'>) {
  return { Authorization: 'Bearer ' + token.accessToken }
}

function oauthRequest(config: XConfig, endpoint: 'token' | 'revoke', fields: Record<string, string>) {
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
  if (config.clientSecret) {
    const creds = Buffer.from(config.clientId + ':' + config.clientSecret, 'utf8')
    headers.Authorization = 'Basic ' + creds.toString('base64')
  } else {
    fields.client_id = config.clientId
  }
  return xRequest('oauth2/' + endpoint, { method: 'POST', headers, body: new URLSearchParams(fields) })
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
})

async function grant(config: XConfig, fields: Record<string, string>) {
  const issued = Date.now()
  const parsed = tokenSchema.safeParse(await oauthRequest(config, 'token', fields))
  if (!parsed.success) throw new Error('X 未提供有效的授权凭证')
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
    expiresAt: issued + 1000 * parsed.data.expires_in,
  }
}

export async function exchangeCode(
  config: XConfig,
  code: string,
  verifier: string,
  charge: Charge,
): Promise<XToken> {
  checkConfig(config)
  if (!code || !/^[\w.~-]{43,128}$/.test(verifier)) throw new Error('X 授权请求无效')
  const grantResult = await grant(config, {
    code,
    code_verifier: verifier,
    grant_type: 'authorization_code',
    redirect_uri: config.redirectUri,
  })
  try {
    await charge('read', 0.01, 'X 账号验证')
    const response = await xRequest('users/me', { headers: bearer(grantResult) })
    const parsed = z
      .object({
        data: z.object({
          id: xId,
          username: z.string().regex(/^[\w]{1,30}$/),
        }),
      })
      .safeParse(response)
    if (!parsed.success) throw new Error('X 未返回有效账号')
    return { ...grantResult, userId: parsed.data.data.id, username: parsed.data.data.username }
  } catch (error) {
    await revoke(config, grantResult).catch(() => {})
    throw error
  }
}

export async function refresh(config: XConfig, token: XToken): Promise<XToken> {
  if (token.expiresAt > Date.now() + 60_000) return token
  if (!token.refreshToken) throw new Error('X 授权已过期，请重新连接')
  const updated = await grant(config, { grant_type: 'refresh_token', refresh_token: token.refreshToken })
  return { ...token, ...updated, refreshToken: updated.refreshToken ?? token.refreshToken }
}

export async function revoke(config: XConfig, token: Pick<XToken, 'accessToken' | 'refreshToken'>) {
  const values = token.refreshToken ? [token.refreshToken, token.accessToken] : [token.accessToken]
  const results = await Promise.allSettled(
    values.map((value) => oauthRequest(config, 'revoke', { token: value })),
  )
  if (results.some((result) => result.status === 'rejected')) {
    throw new Error('未能确认撤销全部凭证，请在 X 的已连接应用中核对')
  }
}
