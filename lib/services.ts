import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { PoolClient } from 'pg'
import { PutObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { Role, Services, Settings } from './types'
import { mutate, now, pool, type Workspace } from './db'
import type { Cost } from './shared'
const home = resolve(process.env.ORBIT_HOME || '.orbit', 'assets')
const bucket = process.env.S3_BUCKET
const s3 = bucket
  ? new S3Client({
      endpoint: process.env.S3_ENDPOINT,
      region: process.env.AWS_REGION || 'auto',
      forcePathStyle: true,
    })
  : undefined
export async function readAsset(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('素材编号无效')
  if (s3) {
    const file = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: 'orbit/' + id }))
    if (!file.Body) throw Error('素材不存在')
    return Buffer.from(await file.Body.transformToByteArray())
  }
  return readFile(resolve(home, id))
}
export async function costs(roles: Role[], client: PoolClient | typeof pool = pool) {
  const result: Record<string, Cost> = {}
  const zones = roles
    .map((r) => ({ id: r.id, zone: r.timezone }))
    .concat({ id: 'all', zone: process.env.TZ || 'UTC' })
  const { rows } = await client.query(
    `select r.id,
 coalesce(sum(cost) filter(where at>=d),0)::float8 as day,coalesce(sum(cost),0)::float8 as month,
 count(*) filter(where kind='search' and at>=d)::int as search,count(*) filter(where kind='image' and at>=d)::int as image,coalesce(sum(tokens),0)::float8 as tokens
 from jsonb_to_recordset($1) as r(id text,zone text)
 cross join lateral (select date_trunc('day',now(),zone) d) bounds
 left join meter on (role=r.id or r.id='all') and at>=date_trunc('month',now(),zone) group by r.id`,
    [JSON.stringify(zones)],
  )
  for (const row of rows) result[row.id] = row
  return result
}
export function limitCheck(c: Cost, limits: Pick<Role, 'dailyBudget' | 'monthlyBudget'>, cost: number) {
  if (!Number.isFinite(cost) || cost < 0) throw Error('费用无效')
  if (
    c.day + cost > limits.dailyBudget + 1e-9 ||
    c.month + cost > limits.monthlyBudget + 1e-9 ||
    c.day >= limits.dailyBudget ||
    c.month >= limits.monthlyBudget
  )
    throw Error('已达预算上限或余额不足，本次调用已暂停')
}
export function services(settings: Settings, roleId = '', actor = 'Orbit'): Services {
  return {
    settings,
    readAsset,
    async saveAsset(bytes, mime, name) {
      if (bytes.length > 12 * 1024 * 1024) throw Error('素材超过 12 MB 上限')
      const id = randomUUID()
      if (s3)
        await s3.send(
          new PutObjectCommand({ Bucket: bucket, Key: 'orbit/' + id, ContentType: mime, Body: bytes }),
        )
      else {
        await mkdir(home, { recursive: true, mode: 0o700 })
        await writeFile(resolve(home, id), bytes, { mode: 0o600 })
      }
      await mutate(actor, (w, tx) => {
        w.assets.push({ id, name, mime, roleId, size: bytes.length, createdAt: now() })
        tx.log('素材', '保存素材 ' + name, roleId, id)
      })
      return id
    },
    async usage(model, input, output) {
      await pool.query("insert into meter(role,kind,cost,detail,tokens) values($1,'tokens',0,$2,$3)", [
        roleId,
        model,
        input + output,
      ])
    },
    async charge(kind, cost, detail) {
      await mutate(actor, async (w, tx) => {
        const r = w.roles.find((r) => r.id === roleId)
        if (roleId && !r) throw Error('角色不存在')
        cost = Math.ceil(cost * 1e6) / 1e6
        const totals = await costs(r ? [r] : [], tx.client)
        limitCheck(totals.all, w.settings, cost)
        if (r) {
          const c = totals[r.id]
          limitCheck(c, r, cost)
          if (
            (kind === 'search' && c.search >= r.searchLimit) ||
            (kind === 'image' && c.image >= r.imageLimit)
          )
            throw Error('角色今日调用次数已达上限')
          if (
            (c.day + cost >= 0.8 * r.dailyBudget && c.day < 0.8 * r.dailyBudget) ||
            (c.month + cost >= 0.8 * r.monthlyBudget && c.month < 0.8 * r.monthlyBudget)
          )
            tx.log('提醒', r.name + ' 已使用 80% 预算', r.id)
        }
        if (
          (totals.all.day + cost >= 0.8 * w.settings.dailyBudget &&
            totals.all.day < 0.8 * w.settings.dailyBudget) ||
          (totals.all.month + cost >= 0.8 * w.settings.monthlyBudget &&
            totals.all.month < 0.8 * w.settings.monthlyBudget)
        )
          tx.log('提醒', '全局预算已使用 80%')
        await tx.client.query('insert into meter(role,kind,cost,detail) values($1,$2,$3,$4)', [
          roleId,
          kind,
          cost,
          detail,
        ])
      })
    },
  }
}
export function required<T>(v: T | undefined | null, msg = '未找到对应记录'): T {
  if (!v) throw Error(msg)
  return v
}
export const roleOf = (w: Workspace, id: string) =>
  required(
    w.roles.find((r) => r.id === id),
    '请先选择运营角色',
  )
export const draftOf = (w: Workspace, id: string) =>
  required(
    w.drafts.find((d) => d.id === id),
    '未找到稿件',
  )
export const topicsOf = (w: Workspace, ids: string[]) =>
  ids.map((id) =>
    required(
      w.topics.find((t) => t.id === id),
      '未找到选题',
    ),
  )
