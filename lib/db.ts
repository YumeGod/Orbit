import pg, { type PoolClient } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { pgTable, text, jsonb, timestamp } from 'drizzle-orm/pg-core'
import { desc, eq } from 'drizzle-orm'
import { randomUUID as uuid } from 'node:crypto'
import { seal, unseal, passwordHash } from './crypto'
import { defaultSettings, newRole, newSource, type Action, type Member, type Report } from './shared'
import type { Role, State, Settings, Raw } from './types'
import initial from '../data/initial.json'
export const now = () => new Date().toISOString()
export const origin = () => new URL(process.env.ORBIT_URL || 'http://127.0.0.1:3210').origin
const g = globalThis as typeof globalThis & { orbitPool?: pg.Pool; orbitReady?: Promise<void> }
export const pool = (g.orbitPool ??= new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 12,
  connectionTimeoutMillis: 8000,
}))
if (!pool.listenerCount('error')) pool.on('error', (e) => console.error('数据库连接已断开', e.message))
const orm = drizzle(pool)
const activity = pgTable('activity', {
  id: text().primaryKey(),
  at: timestamp({ withTimezone: true }).notNull(),
  data: jsonb().$type<Action>().notNull(),
})
const history = pgTable('history', {
  id: text().primaryKey(),
  entity: text().notNull(),
  at: timestamp({ withTimezone: true }).notNull(),
  data: jsonb().notNull(),
})
export const logs = async () =>
  (await orm.select().from(activity).orderBy(desc(activity.at)).limit(160)).map((x) => x.data)
export const versions = async (id: string) =>
  orm.select().from(history).where(eq(history.entity, id)).orderBy(desc(history.at)).limit(80)
export type Workspace = State & { reports: Report[] }
export type TX = {
  client: PoolClient
  log: (kind: string, message: string, roleId?: string, entityId?: string) => void
  version: (value: { id: string }) => void
}
export async function transaction<T>(callback: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect()
  try {
    await client.query('begin')
    const result = await callback(client)
    await client.query('commit')
    return result
  } catch (e) {
    await client.query('rollback')
    throw e
  } finally {
    client.release()
  }
}
export async function lock(client: PoolClient) {
  await client.query('select pg_advisory_xact_lock(51992104)')
}
const secretNames = ['openai', 'tavily', 'xClientId', 'xClientSecret'] as const
export function sanitize(settings: Settings) {
  const safe = { ...settings }
  for (const k of secretNames) delete safe[k]
  delete safe.baseURL
  return safe
}
export function configured(settings: Settings) {
  return secretNames.filter((k) => !!settings[k])
}
async function load(client: PoolClient) {
  const result: Workspace = {
    roles: [],
    topics: [],
    sources: [],
    drafts: [],
    assets: [],
    reports: [],
    settings: {
      ...defaultSettings,
      openai: process.env.OPENAI_API_KEY,
      tavily: process.env.TAVILY_API_KEY,
      xClientId: process.env.X_CLIENT_ID,
      xClientSecret: process.env.X_CLIENT_SECRET,
    },
  }
  const rows = await client.query('select kind,data from records order by seq desc')
  for (const { kind, data } of rows.rows) {
    if (kind === 'settings') result.settings = unseal(data)
    else (result[kind as keyof Omit<Workspace, 'settings'>] as unknown[]).push(data)
  }
  result.settings.callback = origin() + '/api/oauth/callback'
  return result
}
export async function read() {
  await ready()
  return transaction(load)
}
function records(w: Workspace) {
  const map = new Map<string, string>()
  for (const k of ['roles', 'topics', 'sources', 'drafts', 'assets', 'reports'] as const)
    for (const v of w[k]) map.set(k + '/' + v.id, JSON.stringify(v))
  map.set('settings/main', JSON.stringify(w.settings))
  return map
}
// Serialise only the short local state transition. Do network and generation outside the lock.
async function change<T>(actor: string, fn: (w: Workspace, tx: TX) => T | Promise<T>) {
  return transaction(async (client) => {
    await lock(client)
    const state = await load(client),
      prev = records(state)
    const events: Action[] = [],
      snapshots: { id: string; entity: string; data: unknown; at: Date }[] = []
    const tx: TX = {
      client,
      log: (kind, message, roleId, entityId) =>
        events.push({ id: uuid(), actor, at: now(), kind, message, roleId, entityId }),
      version: (v) => snapshots.push({ id: uuid(), entity: v.id, data: structuredClone(v), at: new Date() }),
    }
    const result = await fn(state, tx)
    for (const [key, next] of records(state)) {
      const old = prev.get(key)
      prev.delete(key)
      if (old === next) continue
      const [kind, ...rest] = key.split('/'),
        id = rest.join('/')
      await client.query(
        'insert into records(kind,id,data) values($1,$2,$3) on conflict(kind,id) do update set data=excluded.data',
        [kind, id, kind === 'settings' ? JSON.stringify(seal(state.settings)) : next],
      )
    }
    for (const key of prev.keys()) {
      const [kind, ...rest] = key.split('/')
      await client.query('delete from records where kind=$1 and id=$2', [kind, rest.join('/')])
    }
    const db = drizzle(client)
    if (events.length)
      await db.insert(activity).values(events.map((data) => ({ id: data.id, data, at: new Date(data.at) })))
    if (snapshots.length) await db.insert(history).values(snapshots)
    return result
  })
}
export async function mutate<T>(actor: string, fn: (w: Workspace, tx: TX) => T | Promise<T>) {
  await ready()
  return change(actor, fn)
}
export async function log(actor: string, kind: string, message: string, roleId?: string, entityId?: string) {
  const data: Action = { id: uuid(), actor, at: now(), kind, message, roleId, entityId }
  await orm.insert(activity).values({ id: data.id, at: new Date(data.at), data })
}
export const schema = `
create table if not exists records(seq bigserial,kind text,id text,data jsonb not null,primary key(kind,id));
create table if not exists members(id text primary key,name text unique not null,access text not null,pass text not null);
create table if not exists sessions(id text primary key,member text references members(id) on delete cascade,expires timestamptz not null);
create table if not exists attempts(name text,at timestamptz default now());
create table if not exists activity(id text primary key,at timestamptz not null,data jsonb not null);
create index if not exists activity_at on activity(at desc);
create table if not exists history(id text primary key,entity text,at timestamptz not null,data jsonb not null);
create index if not exists history_entity on history(entity,at desc);
create table if not exists accounts(role text primary key,username text,secret text not null);
create table if not exists grants_x(id text primary key,member text,role text,secret text,at timestamptz default now());
create table if not exists meter(id bigserial primary key,role text,kind text,cost numeric(16,6),detail text,tokens integer default 0,at timestamptz default now());
create index if not exists meter_at on meter(at desc);
create table if not exists meta(key text primary key,value text);
`
async function initialize() {
  if (!process.env.DATABASE_URL) throw Error('缺少数据库连接')
  await transaction(async (c) => {
    await lock(c)
    await c.query(schema)
  })
  if ((await pool.query("select 1 from meta where key='setup'")).rowCount) return
  const { ingest } = await import('./intel/index')
  await change('Orbit', async (w, tx) => {
    if ((await tx.client.query("select 1 from meta where key='setup'")).rowCount) return
    const pw = process.env.ORBIT_ADMIN_PASSWORD
    if (!pw && process.env.ORBIT_LOCAL !== '1') throw Error('首次部署请配置 ORBIT_ADMIN_PASSWORD')
    await tx.client.query("insert into members(id,name,access,pass) values('admin','admin','admin',$1)", [
      pw ? await passwordHash(pw) : '',
    ])
    const base = (props: Partial<Role>): Role => ({
      ...newRole(),
      maxAgeHours: 336,
      createdAt: now(),
      ...props,
    })
    w.roles.push(
      base({
        id: 'frontier',
        name: 'AI Frontier',
        positioning: '全球 AI 开发工具情报',
        audience: '中文独立开发者',
        prompt:
          '追踪全球 AI 开发工具、模型更新和开源项目，优先官方英文与日文公告。说明变化、影响以及开发者如何利用。',
        keywords: [
          'AI',
          'Copilot',
          'OpenAI',
          'Claude',
          'GPT',
          'agents',
          'Gemini',
          'language model',
          'MCP',
          'AI 编程',
        ],
        exclude: ['融资', '赞助广告'],
      }),
      base({
        id: 'design',
        name: 'Design Radar',
        avatar: 'bloom',
        color: '#f07443',
        positioning: '设计与视觉趋势',
        prompt: '关注设计师工作流、图像生成、创意工具和交互设计，给出具体的应用建议。',
        audience: '产品设计师',
        keywords: [
          'image generation',
          '设计',
          'Figma',
          'typography',
          'image',
          'UI design',
          '插画',
          'illustration',
        ],
        channels: ['carousel'],
        mode: 'create',
      }),
      base({
        id: 'indie',
        name: 'Indie Hacker',
        avatar: 'stack',
        color: '#15987b',
        positioning: '独立开发与产品实践',
        audience: '独立开发者',
        prompt: '从独立开发的视角分析产品开发、交付与商业化，优先实用的案例。',
        keywords: [
          'developer',
          'automation',
          'workflow',
          'github actions',
          '开源',
          'API',
          'debugging',
          '部署',
          'indie',
        ],
        channels: ['thread'],
      }),
    )
    for (const r of w.roles) tx.version(r)
    w.sources.push(
      ...[
        {
          id: 'github',
          type: 'rss' as const,
          name: 'GitHub Changelog',
          url: 'https://blog.github.com/changelog/feed/',
        },
        {
          id: 'vscode',
          type: 'site' as const,
          name: 'VS Code 更新日志',
          url: 'https://code.visualstudio.com/updates',
        },
      ].map((x) => ({
        ...newSource(),
        ...x,
        roleIds: w.roles.map((r) => r.id),
        trust: 'official' as const,
        weight: 98,
        count: initial.filter((i) => i.sourceId === x.id).length,
        lastCheck: initial.find((i) => i.sourceId === x.id)?.fetchedAt,
      })),
    )
    ingest(
      w,
      initial as Raw[],
      w.roles.map((r) => r.id),
    )
    tx.log('采集', '导入 GitHub 与 VS Code 的公开更新，共 ' + w.topics.length + ' 个事件')
    await tx.client.query("insert into meta values('setup',$1)", [now()])
  })
}
export function ready() {
  return (g.orbitReady ??= initialize().catch((e) => {
    g.orbitReady = undefined
    throw e
  }))
}
export async function team(): Promise<Member[]> {
  return (await pool.query('select id,name,access from members order by name')).rows
}
export async function meta(key: string, value?: string) {
  if (value !== undefined)
    await pool.query('insert into meta values($1,$2) on conflict(key) do update set value=excluded.value', [
      key,
      value,
    ])
  return (await pool.query('select value from meta where key=$1', [key])).rows[0]?.value as string | undefined
}
