import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import EmbeddedPostgres from 'embedded-postgres'
import type { Draft, Topic } from '../lib/types'

async function freePort() {
  const probe = createServer()
  await new Promise<void>((ok, fail) => probe.once('error', fail).listen(0, '127.0.0.1', ok))
  const address = probe.address()
  assert(address && typeof address !== 'string')
  await new Promise<void>((ok) => probe.close(() => ok()))
  return address.port
}

// A throwaway cluster prevents test runs from using the operator's data or credentials.
test(
  'durable authorization, concurrent job claims, crash recovery and disconnect',
  {
    skip: process.getuid?.() === 0 ? 'PostgreSQL cannot initialize as root' : false,
    timeout: 60_000,
  },
  async (t) => {
    const port = await freePort()
    const home = await mkdtemp(join(tmpdir(), 'orbit-x-'))
    const password = randomBytes(20).toString('hex')
    const db = new EmbeddedPostgres({
      user: 'orbit',
      port,
      password,
      authMethod: 'scram-sha-256',
      databaseDir: join(home, 'pg'),
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
      postgresFlags: ['-h', '127.0.0.1', '-k', home],
      autoRehydrateSymlinks: true,
      onLog: () => {},
    })
    let started = false
    let end: () => Promise<void> = async () => {}
    t.after(async () => {
      await end()
      if (started) await db.stop()
      await rm(home, { recursive: true, force: true })
    })
    await db.initialise()
    await db.start()
    started = true
    process.env.DATABASE_URL = `postgresql://orbit:${password}@127.0.0.1:${port}/postgres`
    process.env.ORBIT_KEY = randomBytes(32).toString('hex')
    process.env.ORBIT_LOCAL = '1'
    process.env.ORBIT_HOME = home
    process.env.ORBIT_URL = 'http://127.0.0.1:3210'
    delete process.env.ORBIT_ADMIN_PASSWORD
    delete process.env.S3_BUCKET
    const { mutate, read, transaction, pool, now } = await import('../lib/db')
    end = async () => {
      // pg-pool resolves end() before its idle sockets have actually closed.
      let live = pool.totalCount
      const drained = new Promise<void>((resolve) => {
        if (!live) resolve()
        pool.on('remove', () => {
          if (!--live) resolve()
        })
      })
      await pool.end()
      await drained
    }
    const { connect, callback, accountId, disconnect, sendDue, syncDraft } =
      await import('../lib/delivery/accounts')
    let posts = 0,
      reads = 0,
      grants = 0,
      revokes = 0
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.endsWith('/oauth2/token')) {
        grants++
        return Response.json({
          access_token: 'access-secret',
          refresh_token: 'refresh-secret',
          expires_in: 7200,
        })
      }
      if (url.endsWith('/users/me')) return Response.json({ data: { id: '300', username: 'orbit_test' } })
      if (url.endsWith('/oauth2/revoke')) {
        revokes++
        return new Response(null, { status: 200 })
      }
      if (url.includes('/users/300/tweets?')) {
        reads++
        return Response.json({ data: [] })
      }
      if (url.includes('/tweets/400?'))
        return Response.json({ data: { id: '400', public_metrics: { like_count: 26 } } })
      if (url.endsWith('/2/tweets')) {
        posts++
        return Response.json({ data: { id: '400' } })
      }
      throw Error('unexpected HTTP request')
    })
    const roleId = 'frontier'
    const when = now()
    const topic: Topic = {
      id: 'sample',
      title: 'Copilot 编辑器发布更新',
      summary: 'Copilot 新增代码审查功能。',
      conflicts: [],
      facts: [],
      evidence: [
        {
          title: 'Copilot 发布新功能',
          url: 'https://github.blog/changelog/example',
          sourceId: 'github',
          text: '开发者现在可以在编辑器中开启代码审查。',
          trust: 'official',
          weight: 98,
          fetchedAt: when,
          publishedAt: when,
        },
      ],
      scores: {
        [roleId]: { value: 89, status: 'priority', parts: [], reasons: [], matches: [], similar: [] },
      },
      createdAt: when,
      updatedAt: when,
      verification: 'verified',
    }
    const draft: Draft = {
      id: 'scheduled',
      roleId,
      topicIds: [topic.id],
      title: topic.title,
      body: topic.summary,
      status: 'scheduled',
      scheduledAt: when,
      approvedAt: when,
      revision: 1,
      approvedRevision: 1,
      updatedAt: when,
      createdAt: when,
      tags: [],
      slides: [],
      checks: [],
      angle: '编辑器',
      format: 'short',
      xUserId: '300',
    }
    await mutate('test', (w) => {
      Object.assign(w.settings, { xClientId: 'test-app', xClientSecret: 'test-secret' })
      Object.assign(
        w.roles.find((r) => r.id === roleId)!,
        { timezone: 'UTC', quietStart: '00:00', quietEnd: '00:00', minInterval: 0 },
      )
      w.topics = [topic]
      w.drafts = [draft]
    })
    const session = 'mock-login'
    const state = new URL(await connect(roleId, session)).searchParams.get('state')!
    await assert.rejects(() => callback('code', state, 'other-login'), /会话/)
    await callback('code', state, session)
    await assert.rejects(() => callback('code', state, session), /失效/)
    assert.equal(grants, 1)
    assert.equal(await transaction((c) => accountId(c, roleId)), '300')
    const account = (await pool.query('select secret from accounts')).rows[0]
    assert(!account.secret.includes('access-secret'))
    await Promise.all([sendDue(draft.id), sendDue(draft.id), sendDue(draft.id)])
    const published = (await read()).drafts.find((d) => d.id === draft.id)!
    assert.equal(published.status, 'published', published.error)
    assert.deepEqual(published.postIds, ['400'])
    assert.equal(posts, 1)
    await syncDraft(draft.id)
    assert.equal((await read()).drafts.find((d) => d.id === draft.id)?.metrics?.like_count, 26)
    const old = new Date(Date.now() - 310_000).toISOString()
    await mutate('test', (w) => {
      w.drafts.push(
        { ...draft, id: 'crash', body: '崩溃恢复稿件', attemptedAt: old, updatedAt: old, status: 'sending' },
        { ...draft, id: 'duplicate' },
        { ...draft, id: 'edited', body: '旧版审核不允许继续使用', revision: 2 },
        { ...draft, id: 'wrong-user', body: '授权账号必须相同', xUserId: '999' },
        { ...draft, id: 'pending', body: '即将解除账号授权' },
      )
    })
    await Promise.all(['crash', 'crash', 'duplicate', 'edited', 'wrong-user'].map(sendDue))
    await sendDue('crash')
    const drafts = (await read()).drafts
    assert.equal(drafts.find((d) => d.id === 'crash')?.status, 'uncertain')
    assert.equal(reads, 1)
    assert.equal(posts, 1)
    for (const id of ['duplicate', 'edited', 'wrong-user'])
      assert.equal(drafts.find((d) => d.id === id)?.status, 'paused')
    await mutate('test', (w) => {
      w.roles.find((r) => r.id === roleId)!.dailyBudget = 0
      w.drafts.push({ ...draft, id: 'capped', body: '预算不足时不要对外发送' })
    })
    await sendDue('capped')
    assert.match((await read()).drafts.find((d) => d.id === 'capped')!.error!, /预算/)
    assert.equal(posts, 1)
    await disconnect(roleId)
    assert.equal(revokes, 2)
    assert.equal(await transaction((c) => accountId(c, roleId)), undefined)
    const paused = (await read()).drafts.find((d) => d.id === 'pending')
    assert.equal(paused?.status, 'paused')
    assert.equal(paused?.approvedRevision, undefined)
    await sendDue('pending')
    assert.equal(posts, 1)
  },
)
