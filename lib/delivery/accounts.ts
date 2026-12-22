import type { PoolClient } from 'pg'
import { hash, seal, unseal } from '../crypto'
import { log, mutate, now, read, transaction, type TX, type Workspace } from '../db'
import { score } from '../intel/index'
import { draftOf, required, roleOf, services, topicsOf } from '../services'
import { checks, render } from '../studio/index'
import type { Draft, Settings } from '../types'
import { exchangeCode, oauthStart, refresh, revoke, type XConfig, type XToken } from './oauth'
import { metrics, publish, reconcile, type DeliveryResult } from './publisher'
import { rules } from './rules'

const actor = 'Orbit · X'
const message = (e: unknown) => (e instanceof Error ? e.message.slice(0, 300) : 'X 操作失败')
const clientConfig = (settings: Settings): XConfig => ({
  clientId: required(settings.xClientId, '请先配置 X 客户端 ID'),
  clientSecret: settings.xClientSecret,
  redirectUri: settings.callback,
})
type Grant = { verifier: string; app: string }
type SavedAccount = XToken & { app: string }
type Account = { token: SavedAccount; secret: string }

async function account(client: PoolClient, roleId: string): Promise<Account | undefined> {
  const { rows } = await client.query('select secret from accounts where role=$1', [roleId])
  const secret = rows[0]?.secret
  return secret ? { token: unseal<SavedAccount>(secret), secret } : undefined
}

export async function accountId(client: PoolClient, roleId: string) {
  return (await account(client, roleId))?.token.userId
}

export async function connect(roleId: string, sessionId: string): Promise<string> {
  if (!sessionId) throw Error('请重新登录后授权')
  return mutate(actor, async (w, tx) => {
    const role = roleOf(w, roleId)
    const config = clientConfig(w.settings)
    const { state, verifier, url } = oauthStart(config)
    const payload: Grant = { verifier, app: hash(JSON.stringify(config)) }
    await tx.client.query("delete from grants_x where role=$1 or at<now()-interval '10 minutes'", [role.id])
    await tx.client.query('insert into grants_x(id,member,role,secret) values ($1,$2,$3,$4)', [
      hash(state),
      hash(sessionId),
      role.id,
      seal(payload),
    ])
    tx.log('授权', '发起 X 授权 · ' + role.name, role.id)
    return url
  })
}

export async function callback(code: string, state: string, sessionId: string): Promise<void> {
  if (!code || !state || !sessionId) throw Error('X 授权未完成')
  // Consume once before any HTTP call. Retain a cancellation marker until the
  // exchange completes, so disconnecting or starting a newer flow wins a race.
  const key = hash(state)
  const claim = await mutate(actor, async (w, tx) => {
    const result = await tx.client.query(
      `update grants_x set member=null where id=$1 and member=$2 and at>now()-interval '10 minutes'
        returning role,secret`,
      [key, hash(sessionId)],
    )
    const row = required(result.rows[0], 'X 授权已失效或会话不匹配，请重新授权')
    const grant = unseal<Grant>(row.secret)
    const config = clientConfig(w.settings)
    if (grant.app !== hash(JSON.stringify(config))) throw Error('X 应用设置已改变，请重新授权')
    return { config, grant, roleId: roleOf(w, row.role).id, settings: w.settings }
  })
  const { config, grant, roleId, settings } = claim
  const token = await exchangeCode(config, code, grant.verifier, services(settings, roleId, actor).charge)
  try {
    await mutate(actor, async (w, tx) => {
      const role = roleOf(w, roleId)
      const { rowCount } = await tx.client.query(
        "delete from grants_x where id=$1 and member is null and at>now()-interval '10 minutes'",
        [key],
      )
      if (!rowCount || grant.app !== hash(JSON.stringify(clientConfig(w.settings)))) {
        throw Error('授权已取消，请重新连接')
      }
      const bound = await accountId(tx.client, roleId)
      if (bound && bound !== token.userId) throw Error('请先解除原账号绑定再更换账号')
      const secret = seal({ ...token, app: hash(config.clientId) })
      await tx.client.query(
        `insert into accounts(role,username,secret) values($1,$2,$3)
          on conflict(role) do update set username=excluded.username,secret=excluded.secret`,
        [role.id, token.username, secret],
      )
      tx.log('授权', role.name + ' 已连接 @' + token.username, role.id)
    })
  } catch (error) {
    await revoke(config, token).catch(() => {})
    throw error
  }
}

export async function disconnect(roleId: string): Promise<void> {
  // Local cancellation commits even if the provider cannot be reached.
  const deleted = await mutate(actor, async (w, tx) => {
    const role = roleOf(w, roleId)
    await tx.client.query('delete from grants_x where role=$1', [role.id])
    const { rows } = await tx.client.query('delete from accounts where role=$1 returning secret', [role.id])
    for (const draft of w.drafts) {
      if (draft.roleId === role.id && draft.xUserId && ['scheduled', 'paused'].includes(draft.status)) {
        draft.status = 'paused'
        draft.approvedRevision = undefined
        draft.approvedAt = undefined
        draft.auto = false
        draft.error = 'X 账号已断开，请确认授权后重新审核并排期'
        draft.updatedAt = now()
      }
    }
    tx.log('授权', role.name + ' 已解除本地 X 授权', role.id)
    return { settings: w.settings, secret: rows[0]?.secret }
  })
  if (!deleted.secret) return
  try {
    const config = clientConfig(deleted.settings)
    const token = unseal<SavedAccount>(deleted.secret)
    if (token.app !== hash(config.clientId)) throw Error('绑定的 X 应用已改变')
    await revoke(config, token)
  } catch {
    const hint = '本地授权已解除，未能确认远端撤销。请在 X 的已连接应用中核对'
    await log(actor, '提醒', hint, roleId)
    throw Error(hint)
  }
}

function verifyTarget(a: Account | undefined, d: Draft, config: XConfig): asserts a is Account {
  if (!a || !d.xUserId || d.xUserId !== a.token.userId || a.token.app !== hash(config.clientId)) {
    throw Error('原 X 账号未连接或应用已变更，请核对授权')
  }
}

async function saveToken(client: PoolClient, roleId: string, a: Account, token: XToken): Promise<Account> {
  const saved = { ...token, app: a.token.app }
  const secret = seal(saved)
  const result = await client.query('update accounts set secret=$1 where role=$2 and secret=$3', [
    secret,
    roleId,
    a.secret,
  ])
  if (!result.rowCount) throw Error('X 授权已改变，本次操作已停止')
  return { token: saved, secret }
}

// Serialize refresh-token rotation per account, without taking the workspace
// mutation lock. A concurrent disconnect makes the compare-and-swap above fail.
async function freshAccount(d: Draft, config: XConfig): Promise<Account> {
  return transaction(async (client) => {
    await client.query('select pg_advisory_xact_lock(81477,hashtext($1))', [d.roleId])
    const a = await account(client, d.roleId)
    verifyTarget(a, d, config)
    const token = await refresh(config, a.token)
    return token === a.token ? a : saveToken(client, d.roleId, a, token)
  })
}

async function preflight(w: Workspace, tx: TX, d: Draft) {
  const r = roleOf(w, d.roleId)
  const topics = topicsOf(w, d.topicIds)
  const config = clientConfig(w.settings)
  const linked = await account(tx.client, r.id)
  verifyTarget(linked, d, config)
  const issues = [...rules(r, d, w), ...checks(r, topics, d, d.format)]
  if (issues.length) throw Error(issues[0])
  for (const topic of topics) {
    const fresh = score(r, topic, w.topics)
    if (fresh.status === 'excluded') throw Error('选题已超出时效或不再符合条件')
    if (
      d.auto &&
      (fresh.status !== 'priority' ||
        !topic.evidence.every(
          (e) =>
            e.trust === 'official' &&
            w.sources.some(
              (s) => s.id === e.sourceId && s.active && s.roleIds.includes(r.id) && s.trust === 'official',
            ),
        ))
    ) {
      throw Error('自动发布所需的选题分数或一手来源已失效，请人工复核')
    }
  }
  return { role: r, config, linked }
}

function sameAttempt(before: Draft, current: Draft) {
  return (
    before.revision === current.revision &&
    before.attemptedAt === current.attemptedAt &&
    before.roleId === current.roleId &&
    before.xUserId === current.xUserId
  )
}

async function finish(snapshot: Draft, result: DeliveryResult, pause = false) {
  await mutate(actor, (w, tx) => {
    const d = draftOf(w, snapshot.id)
    if (!sameAttempt(snapshot, d) || !['sending', 'uncertain'].includes(d.status)) return
    if (result.postIds.length < (d.postIds?.length ?? 0)) return
    d.updatedAt = now()
    d.error = result.error
    d.postIds = result.postIds
    d.status = pause && result.status === 'failed' ? 'paused' : result.status
    if (d.status === 'published') {
      d.publishedAt = d.attemptedAt ?? now()
      tx.log('发布', 'X 已确认发布 · ' + d.title, d.roleId, d.id)
    } else tx.log('异常', d.title + ' · ' + d.error, d.roleId, d.id)
  })
}

/** Only "scheduled" can acquire a send claim. Every other replay is a no-op or a read. */
export async function sendDue(draftId: string): Promise<void> {
  const claim = await mutate(actor, async (w, tx) => {
    const d = w.drafts.find((item) => item.id === draftId)
    if (!d) return
    if (d.status === 'sending' && Date.now() - Date.parse(d.updatedAt) >= 300_000) {
      d.status = 'uncertain'
      d.updatedAt = now()
      d.error = '发送中断，正在核对，系统不会重复发送'
      tx.log('提醒', d.error + ' · ' + d.title, d.roleId, d.id)
      return { recover: true as const }
    }
    if (d.status !== 'scheduled' || Date.parse(d.scheduledAt ?? '') > Date.now()) return
    try {
      if (d.postIds?.length) throw Error('稿件已有发送记录')
      const { role, config } = await preflight(w, tx, d)
      d.status = 'sending'
      d.attemptedAt = d.updatedAt = now()
      d.error = undefined
      tx.log('排期', '开始发送 · ' + d.title, d.roleId, d.id)
      return {
        recover: false as const,
        d,
        config,
        settings: w.settings,
        role,
        aiMedia: d.slides.some((s) =>
          w.assets.some(
            (a) => a.id === s.image && a.mime === 'image/jpeg' && /^Orbit-AI-\d+\.jpg$/.test(a.name),
          ),
        ),
      }
    } catch (e) {
      d.status = 'paused'
      d.updatedAt = now()
      d.error = message(e)
      tx.log('提醒', '发布已暂停 · ' + d.title + ' · ' + d.error, d.roleId, d.id)
    }
  })
  if (!claim) return
  if (claim.recover) {
    try {
      await syncDraft(draftId)
    } catch (e) {
      await log(actor, '异常', 'X 核对失败 · ' + message(e), undefined, draftId)
    }
    return
  }
  const { d, role, config, settings, aiMedia } = claim
  const svc = services(settings, role.id, actor)
  let result: DeliveryResult
  let pause = false
  try {
    const images = d.format === 'image' ? [await render(d.roleSnapshot ?? role, d, 0, svc)] : []
    let current = await freshAccount(d, config)
    result = await publish(config, current.token, d, images, {
      aiMedia,
      charge: svc.charge,
      saveToken: async (token) => {
        current = await transaction((client) => saveToken(client, d.roleId, current, token))
      },
      beforeSend: async () => {
        try {
          await mutate(actor, async (w, tx) => {
            const latest = draftOf(w, d.id)
            if (latest.status !== 'sending' || !sameAttempt(d, latest)) throw Error('发送任务已更新或取消')
            const { linked } = await preflight(w, tx, latest)
            if (linked.secret !== current.secret) throw Error('X 授权已改变，请重新确认')
          })
        } catch (e) {
          pause = true
          throw e
        }
      },
      progress: async (postIds) => {
        await mutate(actor, (w) => {
          const latest = draftOf(w, d.id)
          if (!sameAttempt(d, latest) || latest.status !== 'sending') throw Error('发送任务已停止')
          latest.postIds = postIds
          latest.updatedAt = now()
        })
      },
    })
  } catch (e) {
    // All post mutations and ambiguous responses are handled inside publish().
    result = { status: 'failed', postIds: [], error: message(e) }
    pause = true
  }
  await finish(d, result, pause)
}

/** User-initiated or once-only recovery. No path from here to a posting endpoint. */
export async function syncDraft(draftId: string): Promise<void> {
  const w = await read()
  const d = draftOf(w, draftId)
  if (d.status !== 'uncertain' && d.status !== 'published') throw Error('只有已发布或待核对稿件可以同步')
  const { token } = await freshAccount(d, clientConfig(w.settings))
  const { charge } = services(w.settings, d.roleId, actor)
  if (d.status === 'uncertain') {
    await finish(d, await reconcile(token, d, charge))
    return
  }
  if (!d.postIds?.length) throw Error('没有可查询的 X 帖子')
  const totals: Record<string, number> = {}
  for (const id of d.postIds) {
    const values = await metrics(token, id, charge)
    for (const [name, value] of Object.entries(values)) totals[name] = (totals[name] ?? 0) + value
  }
  await mutate(actor, (state, tx) => {
    const latest = draftOf(state, draftId)
    if (latest.status !== 'published' || !sameAttempt(d, latest)) return
    latest.metrics = totals
    tx.log('分析', '已同步 X 互动数据 · ' + d.title, d.roleId, d.id)
  })
}
