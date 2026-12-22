import { randomBytes, randomUUID } from 'node:crypto'
import { hash, passwordHash, verifyPass } from './crypto'
import { log, origin, pool, ready, transaction } from './db'
import type { Member } from './shared'
import type { NextRequest } from 'next/server'
import { z } from 'zod'
export class Denied extends Error {
  constructor(
    message: string,
    public status = 403,
  ) {
    super(message)
  }
}
export function guard(req: NextRequest) {
  const url = new URL(origin())
  if (
    req.headers.get('host') !== url.host ||
    (req.method === 'POST' &&
      (req.headers.get('origin') !== url.origin || req.headers.get('x-orbit') !== '1'))
  )
    throw new Denied('请使用工作台的原始地址')
}
export function sessionID(req: NextRequest) {
  return hash(req.cookies.get('orbit')?.value || '')
}
export async function identify(req: NextRequest): Promise<Member> {
  await ready()
  const { rows } = await pool.query(
    'select m.id,m.name,m.access from members m join sessions s on m.id=s.member where s.id=$1 and s.expires>now()',
    [sessionID(req)],
  )
  if (rows[0]) return rows[0]
  if (await localMode()) return { id: 'admin', name: 'admin', access: 'admin' }
  throw new Denied('请登录', 401)
}
export async function localMode() {
  return (
    process.env.ORBIT_LOCAL === '1' &&
    origin().startsWith('http://127.0.0.1:') &&
    !!(await pool.query("select 1 from members where id='admin' and pass=''")).rowCount
  )
}
const credentials = z.object({
  name: z.string().trim().min(1).max(80),
  password: z.string().min(10).max(256),
})
export async function login(body: unknown) {
  await ready()
  const { name, password } = credentials.parse(body)
  const a = await pool.query(
    "select count(*)::int n from attempts where name=$1 and at>now()-interval '10 minutes'",
    [name],
  )
  if (a.rows[0].n >= 8) throw new Denied('尝试过多，请稍后再试', 429)
  await pool.query('insert into attempts(name) values($1)', [name])
  const row = (await pool.query('select * from members where name=$1', [name])).rows[0]
  if (!row || !(await verifyPass(password, row.pass))) throw new Denied('账号或密码错误', 401)
  const token = randomBytes(32).toString('hex')
  await pool.query('delete from attempts where name=$1', [name])
  await pool.query("insert into sessions values($1,$2,now()+interval '7 days')", [hash(token), row.id])
  await log(name, '登录', '登录工作台')
  return token
}
export async function manageTeam(user: Member, data: Record<string, unknown>) {
  if (user.access !== 'admin') throw new Denied('需要管理员权限')
  if (data.remove) {
    if (data.remove === user.id) throw Error('无法删除当前用户')
    await pool.query("delete from members where id=$1 and id<>'admin'", [data.remove])
    await log(user.name, '成员', '移除成员')
  } else if (data.passwordOnly) {
    const password = z.string().parse(data.password)
    await transaction(async (c) => {
      const prev = (await c.query('select pass from members where id=$1 for update', [user.id])).rows[0]
      if (prev.pass && !(await verifyPass(String(data.old || ''), prev.pass))) throw Error('原密码不正确')
      await c.query('update members set pass=$1 where id=$2', [await passwordHash(password), user.id])
      await c.query('delete from sessions where member=$1', [user.id])
    })
    await log(user.name, '成员', '更新密码，已注销所有会话')
  } else {
    if (await localMode()) throw Error('添加成员前请先设置管理员密码')
    const p = credentials.extend({ access: z.enum(['admin', 'reviewer', 'editor']) }).parse(data)
    const { rowCount } = await pool.query('insert into members values($1,$2,$3,$4) on conflict do nothing', [
      randomUUID(),
      p.name,
      p.access,
      await passwordHash(p.password),
    ])
    if (!rowCount) throw Error('用户名已存在')
    await log(user.name, '成员', '新增成员 ' + p.name)
  }
}
