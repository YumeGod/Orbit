import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Draft } from '../types'
import { bearer, refresh, xId, XHttpError, xRequest, type Charge, type XConfig, type XToken } from './oauth'
import { validateX, threadParts, publishCost } from './rules'

export type DeliveryHooks = {
  charge: Charge
  aiMedia?: boolean
  saveToken: (token: XToken) => Promise<void>
  /** Check fresh global/role pause, permissions, target account, version and send lock. */
  beforeSend: () => Promise<void>
  progress: (postIds: string[]) => Promise<void>
}
export type DeliveryResult = {
  status: 'published' | 'uncertain' | 'failed'
  postIds: string[]
  error?: string
}
export interface PublisherAdapter {
  validate: (draft: Draft) => string[]
  publish: (
    config: XConfig,
    token: XToken,
    draft: Draft,
    images: Buffer[],
    hooks: DeliveryHooks,
  ) => Promise<DeliveryResult>
  reconcile: (token: XToken, draft: Draft, charge: Charge) => Promise<DeliveryResult>
}

const postId = z.object({ data: z.object({ id: xId }) })
const incomplete = '未能确认全部帖子，已停止发送。请核对 X 账号时间线'
function problem(error: unknown) {
  return error instanceof Error ? error.message : '与 X 通信失败'
}

async function write(token: XToken, path: string, body: object, key?: string) {
  const result = await xRequest(path, {
    method: 'POST',
    headers: {
      ...bearer(token),
      'Content-Type': 'application/json',
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: JSON.stringify(body),
  })
  const parsed = postId.safeParse(result)
  if (!parsed.success) throw new Error('X 未提供有效结果编号')
  return parsed.data.data.id
}

// X's v2 field guide uses tweet.fields, while newer endpoint schemas use
// post.fields. A 400 rejected read returned no billable resources. This
// compatibility branch is GET-only and cannot replay a post mutation.
async function readPosts(token: XToken, path: string, fields: string, params = new URLSearchParams()) {
  const options = { headers: bearer(token) }
  params.set('tweet.fields', fields)
  try {
    return await xRequest(path + '?' + params, options)
  } catch (error) {
    if (!(error instanceof XHttpError) || error.status !== 400) throw error
    params.delete('tweet.fields')
    params.set('post.fields', fields.replace('referenced_tweets', 'referenced_posts'))
    return xRequest(path + '?' + params, options)
  }
}

const timelinePost = z.object({
  id: xId,
  text: z.string(),
  author_id: xId,
  created_at: z.string(),
  entities: z
    .object({ urls: z.array(z.object({ url: z.string(), expanded_url: z.string() })).optional() })
    .optional(),
  attachments: z.object({ media_keys: z.array(z.string()).optional() }).optional(),
  referenced_posts: z.array(z.object({ type: z.string(), id: xId })).optional(),
  referenced_tweets: z.array(z.object({ type: z.string(), id: xId })).optional(),
})
type TimelinePost = z.infer<typeof timelinePost>
const normalized = (text: string) => text.replace(/\r\n/g, '\n').trim().normalize('NFC')

function matches(post: TimelinePost, text: string, previous: string | undefined, image: boolean) {
  const refs = post.referenced_posts ?? post.referenced_tweets ?? []
  if (refs.some((r) => r.type === 'retweeted')) return false
  if (refs.find((r) => r.type === 'replied_to')?.id !== previous) return false
  if (Boolean(post.attachments?.media_keys?.length) !== image) return false
  let body = post.text
  for (const url of post.entities?.urls ?? []) {
    body = body.replaceAll(url.url, () => url.expanded_url)
  }
  if (image) {
    // X appends an implicit t.co media link to some post representations.
    body = body.replace(
      /\s+https:\/\/(?:t\.co\/\w+|(?:twitter|x)\.com\/\w+\/status\/\d+\/photo\/\d+)\s*$/,
      '',
    )
  }
  return normalized(body) === normalized(text)
}

/**
 * Recovery is strictly read-only. A post found by text alone is insufficient:
 * require this account, attempt window, attachment kind, reply chain and a unique match.
 * A missing, delayed or ambiguous timeline result never authorizes a resend.
 */
export async function reconcile(token: XToken, draft: Draft, charge: Charge): Promise<DeliveryResult> {
  const postIds = [...(draft.postIds ?? [])]
  const parts = threadParts(draft)
  const start = Date.parse(draft.attemptedAt ?? '') - 15_000
  const end = start + 15 * 60_000
  if (
    !Number.isFinite(start) ||
    !xId.safeParse(token.userId).success ||
    (draft.xUserId && draft.xUserId !== token.userId) ||
    !['sending', 'uncertain', 'published'].includes(draft.status)
  ) {
    return { status: 'uncertain', postIds, error: '缺少有效的 X 发送记录，请手动核对' }
  }
  if (postIds.length === parts.length && postIds.every((s) => xId.safeParse(s).success)) {
    return { status: 'published', postIds }
  }
  const size = Math.min(100, Math.max(5, parts.length + 2))
  const params = new URLSearchParams({
    start_time: new Date(start).toISOString(),
    max_results: String(size),
  })
  if (end < Date.now() - 60_000) params.set('end_time', new Date(end).toISOString())
  try {
    // Reserve the upper bound as reads are metered per resource returned.
    await charge('read', size * 0.005, 'X 核对时间线（按最大返回条数预留）')
    const response = await readPosts(
      token,
      `users/${token.userId}/tweets`,
      'created_at,author_id,entities,attachments,referenced_tweets',
      params,
    )
    const parsed = z
      .object({
        data: z.array(timelinePost),
        meta: z.object({ next_token: z.string().optional() }).optional(),
      })
      .safeParse(response)
    if (parsed.success && !parsed.data.meta?.next_token) {
      const posts = parsed.data.data.filter(
        (post) =>
          post.author_id === token.userId &&
          Date.parse(post.created_at) >= start &&
          Date.parse(post.created_at) <= end,
      )
      for (let i = postIds.length; i < parts.length; i++) {
        const hits = posts.filter(
          (p) => !postIds.includes(p.id) && matches(p, parts[i], postIds[i - 1], draft.format === 'image'),
        )
        if (hits.length !== 1) break
        postIds.push(hits[0].id)
      }
    }
  } catch (error) {
    return { status: 'uncertain', postIds, error: incomplete + '。' + problem(error) }
  }
  return postIds.length === parts.length
    ? { status: 'published', postIds }
    : { status: 'uncertain', postIds, error: incomplete }
}

/** Accept only a newly acquired, durable "sending" claim. Never resume a thread by posting. */
export async function publish(
  config: XConfig,
  token: XToken,
  draft: Draft,
  images: Buffer[],
  hooks: DeliveryHooks,
): Promise<DeliveryResult> {
  if (draft.postIds?.length || ['published', 'uncertain'].includes(draft.status)) {
    return { status: 'uncertain', postIds: draft.postIds ?? [], error: '已有发送记录，只能核对结果' }
  }
  const postIds: string[] = []
  try {
    if (
      draft.status !== 'sending' ||
      (draft.xUserId && draft.xUserId !== token.userId) ||
      !Number.isFinite(Date.parse(draft.attemptedAt ?? '')) ||
      draft.approvedRevision !== draft.revision ||
      (!draft.auto && !draft.approvedAt)
    ) {
      throw new Error('缺少发送凭证或当前版本的审核记录')
    }
    const issues = validateX(draft)
    if (issues.length || draft.checks.length) throw new Error(issues[0] ?? draft.checks[0])
    if (
      Boolean(images.length) !== (draft.format === 'image') ||
      images.length > 20 ||
      images.some((buffer) => !buffer.length || buffer.length > 5_000_000)
    ) {
      throw new Error('X 图文须提供 1 至 20 张图片，每张不超过 5 MB')
    }
    await hooks.beforeSend()
    const current = await refresh(config, token)
    if (current !== token) await hooks.saveToken(current)
    const parts = threadParts(draft)
    // Pre-authorize the entire thread so a budget rejection cannot strand a partial post.
    await hooks.charge('publish', publishCost(draft), `X 发布预留 · ${parts.length} 条`)
    const mediaIds = []
    for (const buffer of images) {
      await hooks.beforeSend()
      mediaIds.push(
        await write(current, 'media/upload', {
          media: buffer.toString('base64'),
          media_category: 'tweet_image',
        }),
      )
    }
    for (const [i, text] of parts.entries()) {
      await hooks.beforeSend()
      const body = {
        text,
        ...(i > 0 ? { reply: { in_reply_to_tweet_id: postIds[i - 1] } } : {}),
        ...(mediaIds.length
          ? { media: { media_ids: mediaIds }, made_with_ai: hooks.aiMedia || undefined }
          : {}),
      }
      // A provider key is additional protection. Correctness never depends on it being honored.
      const key = createHash('sha256')
        .update(JSON.stringify([current.userId, draft.id, draft.revision, i]))
        .digest('hex')
      try {
        postIds.push(await write(current, 'tweets', body, key))
      } catch (error) {
        if (
          error instanceof XHttpError &&
          error.status >= 400 &&
          error.status < 500 &&
          ![408, 409].includes(error.status)
        )
          throw error
        return reconcile(current, { ...draft, postIds }, hooks.charge)
      }
      await hooks.progress([...postIds])
    }
    return { status: 'published', postIds }
  } catch (error) {
    return {
      status: postIds.length ? 'uncertain' : 'failed',
      postIds,
      error: (postIds.length ? incomplete + '。' : '') + problem(error),
    }
  }
}

export async function metrics(token: XToken, id: string, charge: Charge): Promise<Record<string, number>> {
  if (!xId.safeParse(id).success) throw new Error('X 帖子编号无效')
  await charge('read', 0.005, 'X 互动数据')
  const response = await readPosts(token, 'tweets/' + id, 'public_metrics')
  const parsed = z
    .object({
      data: z.object({
        id: xId,
        public_metrics: z.record(z.string(), z.number().nonnegative()),
      }),
    })
    .safeParse(response)
  if (!parsed.success || parsed.data.data.id !== id) throw new Error('X 未返回可用互动数据')
  return parsed.data.data.public_metrics
}

export const xPublisher: PublisherAdapter = { validate: validateX, publish, reconcile }
