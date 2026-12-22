import 'dotenv/config'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import EmbeddedPostgres from 'embedded-postgres'
import pg from 'pg'
const home = resolve(process.env.ORBIT_HOME || '.orbit')
mkdirSync(home, { recursive: true, mode: 0o700 })
function secret(name: string) {
  const file = resolve(home, name)
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
  return readFileSync(file, 'utf8').trim()
}
const env = process.env
env.ORBIT_HOME = home
env.ORBIT_KEY ||= secret('master.key')
env.PORT ||= '3210'
env.ORBIT_URL ||= 'http://127.0.0.1:' + env.PORT
env.NEXT_TELEMETRY_DISABLED = '1'
env.TZ ||= Intl.DateTimeFormat().resolvedOptions().timeZone
let server: EmbeddedPostgres | undefined
if (!env.DATABASE_URL) {
  const databaseDir = resolve(home, 'pg')
  const port = +(env.ORBIT_PGPORT || 55482)
  const password = secret('database.key')
  env.DATABASE_URL = 'postgresql://orbit:' + password + '@127.0.0.1:' + port + '/postgres'
  server = new EmbeddedPostgres({
    databaseDir,
    user: 'orbit',
    port,
    password,
    authMethod: 'scram-sha-256',
    persistent: true,
    autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-h', '127.0.0.1', '-k', home],
    onLog: () => {},
  })
  if (!existsSync(resolve(databaseDir, 'PG_VERSION'))) await server.initialise()
  const probe = new pg.Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 2000 })
  try {
    await probe.connect()
    await probe.end()
    server = undefined
  } catch {
    await server!.start()
  }
}
const children: ChildProcess[] = []
let quitting = false
async function stop(code = 0) {
  if (quitting) return
  quitting = true
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM')
  await Promise.race([
    Promise.all(
      children.map((c) =>
        c.exitCode !== null || c.signalCode !== null
          ? Promise.resolve()
          : new Promise((done) => c.once('exit', done)),
      ),
    ),
    new Promise((done) => setTimeout(done, 12000)),
  ])
  await server?.stop()
  process.exit(code)
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => void stop())
function run(args: string[], once = false) {
  const child = spawn(process.execPath, args, { stdio: 'inherit', env })
  children.push(child)
  child.on('exit', (code) => void stop(code ?? (once ? 0 : 1)))
}
if (process.argv[2] === 'run') run(['--import', 'tsx', ...process.argv.slice(3)], true)
else {
  env.ORBIT_LOCAL = '1'
  run(['--import', 'tsx', 'scripts/worker.ts'])
  run([
    'node_modules/next/dist/bin/next',
    process.argv[2] || 'dev',
    '--hostname',
    '127.0.0.1',
    '--port',
    env.PORT,
    ...(process.argv[2] === 'dev' ? ['--webpack'] : []),
  ])
}
