import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { PgBoss } from 'pg-boss'
import EmbeddedPostgres from 'embedded-postgres'
import { newRole } from '../lib/shared'
import { screen } from '../lib/intel/screen'
import { ingest, score } from '../lib/intel'
import type { Raw, Services } from '../lib/types'
test('AI 初筛只降低误报，不能修改配置、事实或发布权限', async () => {
  const r = { ...newRole(), id: 'r', name: 'Web', keywords: ['Copilot', 'API'] },
    base = structuredClone(r)
  const fresh: Raw = {
    title: 'Copilot adds a new API',
    text: 'Developers can enable the API using the open source client.',
    trust: 'official',
    url: 'https://example.org/one',
    fetchedAt: new Date().toISOString(),
    weight: 100,
  }
  const [t] = ingest({ topics: [], roles: [r], drafts: [] }, [fresh], [r.id])
  const previous = score(r, t)
  const analyze = async () => ({
    items: [
      {
        index: 0,
        title: '凭空出现 888',
        summary: '链接 https://example.com',
        reason: '偏离方向',
        fit: 12,
        mode: 'auto',
      },
    ],
  })
  await screen(t.evidence, r, { settings: { openai: 'mock' } } as Services, analyze as never)
  const current = score(r, t)
  assert.ok(current.value < previous.value)
  assert.equal(t.evidence[0].displayTitle, undefined)
  assert.deepEqual(r, base)
  r.exclude = ['API']
  assert.equal(score(r, t).status, 'excluded')
})
test(
  '重启后执行持久化任务，预算并发扣减不会超过上限',
  { skip: process.getuid?.() === 0, timeout: 50000 },
  async (t) => {
    const s = createServer()
    s.listen(0, '127.0.0.1')
    await once(s, 'listening')
    const addr = s.address()
    assert(addr && typeof addr !== 'string')
    s.close()
    const port = addr.port,
      home = await mkdtemp(join(tmpdir(), 'orbit-jobs-')),
      password = randomBytes(24).toString('hex')
    const db = new EmbeddedPostgres({
      user: 'orbit',
      port,
      password,
      authMethod: 'scram-sha-256',
      databaseDir: join(home, 'pg'),
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
      postgresFlags: ['-h', '127.0.0.1', '-k', home],
      onLog: () => {},
    })
    const url = 'postgresql://orbit:' + password + '@127.0.0.1:' + port + '/postgres'
    Object.assign(process.env, {
      ORBIT_KEY: password,
      ORBIT_LOCAL: '1',
      ORBIT_HOME: home,
      DATABASE_URL: url,
      S3_BUCKET: '',
      OPENAI_API_KEY: '',
      TAVILY_API_KEY: '',
      ORBIT_ADMIN_PASSWORD: '',
    })
    await db.initialise()
    await db.start()
    const { mutate, pool, read } = await import('../lib/db')
    const { services } = await import('../lib/services')
    const boss = new PgBoss(url)
    const start = () =>
      spawn(process.execPath, ['--import', 'tsx', 'scripts/worker.ts'], {
        stdio: ['ignore', 'pipe', 'inherit'],
      })
    let worker: ReturnType<typeof start> | undefined
    t.after(async () => {
      if (worker && worker.exitCode === null) {
        worker.kill('SIGTERM')
        await once(worker, 'exit', { signal: AbortSignal.timeout(15000) })
      }
      await boss.stop()
      let n = pool.totalCount
      const drained = new Promise<void>((resolve) => {
        if (!n) resolve()
        pool.on('remove', () => {
          if (!--n) resolve()
        })
      })
      await pool.end()
      await drained
      await delay(300)
      await db.stop()
      await rm(home, { recursive: true, force: true })
    })
    await mutate('test', (w) => {
      for (const source of w.sources) source.active = false
      for (const role of w.roles) role.active = false
      w.settings.dailyBudget = 0.01
    })
    const svc = services((await read()).settings, 'frontier')
    const attempts = await Promise.allSettled(Array.from({ length: 7 }, () => svc.charge('text', 0.005)))
    assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 2)
    worker = start()
    await once(worker.stdout, 'data', { signal: AbortSignal.timeout(15000) })
    const exit = once(worker, 'exit')
    worker.kill('SIGKILL')
    await exit
    await boss.start()
    const id = await boss.send('orbit-refresh', { id: 'restart-probe' }, { singletonKey: 'restart-probe' })
    assert(id)
    assert.equal((await boss.getJobById('orbit-refresh', id))?.state, 'created')
    worker = start()
    for (let i = 0; i < 70; i++) {
      if ((await boss.getJobById('orbit-refresh', id))?.state === 'completed') break
      await delay(200)
    }
    assert.equal((await boss.getJobById('orbit-refresh', id))?.state, 'completed')
  },
)
