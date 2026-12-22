import { mkdir, readFile, writeFile, rename, access } from 'node:fs/promises'
import { resolve } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { transaction, lock, log, now } from './db'
import { seal, unseal } from './crypto'
import { readAsset } from './services'
const tables = ['records', 'members', 'activity', 'history', 'accounts', 'meter', 'meta']
type Snapshot = {
  version: 1
  createdAt: string
  tables: Record<string, unknown[]>
  assets: Record<string, string>
}
export async function backup(manual = false) {
  const root = resolve(process.env.ORBIT_HOME || '.orbit', 'backups'),
    file = resolve(root, (manual ? now().replaceAll(':', '-') : now().slice(0, 10)) + '.orbit')
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (
    await access(file).then(
      () => true,
      () => false,
    )
  )
    return
  const data = await transaction(async (c) => {
    await c.query('set transaction isolation level repeatable read')
    const out: Snapshot = { version: 1, createdAt: now(), tables: {}, assets: {} }
    for (const table of tables) out.tables[table] = (await c.query('select * from ' + table)).rows
    return out
  })
  if (!process.env.S3_BUCKET)
    for (const rec of data.tables.records as { kind: string; data: { id: string } }[]) {
      if (rec.kind === 'assets') data.assets[rec.data.id] = (await readAsset(rec.data.id)).toString('base64')
    }
  await writeFile(file + '.new', seal(gzipSync(JSON.stringify(data)).toString('base64')), { mode: 0o600 })
  await rename(file + '.new', file)
  await log('Orbit', '备份', '已完成工作台加密备份')
  return file
}
export async function restore(path: string) {
  const data: Snapshot = JSON.parse(
    gunzipSync(Buffer.from(unseal<string>(await readFile(path, 'utf8')), 'base64')).toString(),
  )
  if (data.version !== 1) throw Error('备份格式无效')
  await transaction(async (c) => {
    await lock(c)
    if ((await c.query("select 1 from meta where key='setup'")).rowCount) throw Error('请在全新空库中恢复')
    for (const table of tables) {
      await c.query(
        'insert into ' + table + ' select * from jsonb_populate_recordset(null::' + table + ', $1::jsonb)',
        [JSON.stringify(data.tables[table])],
      )
    }
    for (const [table, field] of [
      ['records', 'seq'],
      ['meter', 'id'],
    ])
      await c.query(
        "select setval(pg_get_serial_sequence('" +
          table +
          "','" +
          field +
          "'),coalesce(max(" +
          field +
          '),0)+1,false) from ' +
          table,
      )
    const dir = resolve(process.env.ORBIT_HOME || '.orbit', 'assets')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    for (const [id, b64] of Object.entries(data.assets)) {
      if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('无效素材')
      await writeFile(resolve(dir, id), Buffer.from(b64, 'base64'), { mode: 0o600, flag: 'wx' })
    }
    // A restored snapshot may predate a successful send. Never release old reservations.
    await c.query(
      `update records set data=data || '{"status":"uncertain","error":"从备份恢复，请核对平台发送记录"}'::jsonb where kind='drafts' and data->>'status' in ('scheduled','sending')`,
    )
    const row = (await c.query("select data from records where kind='settings'")).rows[0]
    await c.query(
      "insert into records(kind,id,data) values('settings','main',$1) on conflict(kind,id) do update set data=excluded.data",
      [
        JSON.stringify(
          seal({
            ...(row ? unseal<object>(row.data) : (await import('./shared')).defaultSettings),
            paused: true,
          }),
        ),
      ],
    )
  })
  await log('Orbit', '备份', '恢复完成，已暂停发布')
}
