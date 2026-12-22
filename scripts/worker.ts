import 'dotenv/config'
import { PgBoss } from 'pg-boss'
import { ready, log, meta, read, now, pool, mutate } from '../lib/db'
import { allowedNow } from '../lib/delivery/index'
import { sendDue, syncDraft } from '../lib/delivery/accounts'
import { checkSource, produce, report, brief, refreshScore } from '../lib/operations'
import { backup } from '../lib/backup'
await ready()
const boss = new PgBoss({ connectionString: process.env.DATABASE_URL!, monitorIntervalSeconds: 60 })
boss.on('error', (e) => console.error('任务服务', e.message))
await boss.start()
const tasks: Record<string, (id: string) => Promise<unknown>> = {
  collect: (id) => checkSource(id, 'Orbit', true),
  produce: (id) => produce(id),
  deliver: sendDue,
  report: (id) => report(id),
  backup: () => backup(),
  metrics: syncDraft,
  refresh: () =>
    mutate('Orbit', (w) => {
      for (const r of w.roles) refreshScore(w, r)
    }),
}
await boss.createQueue('orbit-failures')
for (const [name, fn] of Object.entries(tasks)) {
  const queue = 'orbit-' + name
  await boss.createQueue(queue, {
    policy: 'exclusive',
    retryLimit: name === 'collect' ? 2 : 1,
    retryDelay: 60,
    expireInSeconds: 900,
    deadLetter: 'orbit-failures',
  })
  await boss.work<{ id: string }>(
    queue,
    { pollingIntervalSeconds: 2, localConcurrency: name === 'collect' ? 3 : 1 },
    async ([job]) => {
      try {
        await fn(job.data.id)
      } catch (e) {
        if (name !== 'collect') await log('Orbit', '异常', name + ' · ' + brief(e))
        throw Error(brief(e))
      }
    },
  )
}
async function queue(name: string, id = 'daily') {
  await boss.send('orbit-' + name, { id }, { singletonKey: id })
}
let busy = false
async function tick() {
  if (busy) return
  busy = true
  try {
    await meta('worker', now())
    const w = await read(),
      time = Date.now()
    for (const d of w.drafts) {
      if (
        (d.status === 'scheduled' && !w.settings.paused && Date.parse(d.scheduledAt!) <= time) ||
        (d.status === 'sending' && Date.parse(d.attemptedAt || d.updatedAt) < time - 300000)
      )
        await queue('deliver', d.id)
    }
    if (time - Number((await meta('housekeeping')) || 0) >= 3600000) {
      await queue('backup')
      await queue('refresh')
      await pool.query(
        "delete from sessions where expires<now();delete from attempts where at<now()-interval '1 hour';delete from grants_x where at<now()-interval '10 minutes'",
      )
      for (const r of w.roles) await queue('report', r.id)
      await meta('housekeeping', String(time))
    }
    for (const s of w.sources) {
      if (
        !s.active ||
        (s.type === 'search' && !w.settings.tavily) ||
        !w.roles.some((r) => s.roleIds.includes(r.id) && r.active && allowedNow(r))
      )
        continue
      if (!s.lastCheck || Date.parse(s.lastCheck) + s.frequencyMinutes * 60000 <= time)
        await queue('collect', s.id)
    }
    if (time - Number((await meta('production')) || 0) >= 300000) {
      for (const r of w.roles) if (r.active && allowedNow(r)) await queue('produce', r.id)
      await meta('production', String(time))
    }
    if (time - Number((await meta('metrics')) || 0) >= 86400000) {
      for (const d of w.drafts)
        if (d.status === 'published' && time - Date.parse(d.publishedAt!) < 7 * 86400000)
          await queue('metrics', d.id)
      await meta('metrics', String(time))
    }
  } catch (e) {
    console.error('调度器', brief(e))
  } finally {
    busy = false
  }
}
await tick()
const timer = setInterval(tick, 15000)
console.log('Orbit 后台已启动')
async function stop() {
  clearInterval(timer)
  await boss.stop({ graceful: true, timeout: 10000 })
  await pool.end()
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
