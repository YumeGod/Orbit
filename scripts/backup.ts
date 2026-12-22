import 'dotenv/config'
import { backup, restore } from '../lib/backup'
import { pool, schema, ready } from '../lib/db'
try {
  if (process.argv[2] && process.argv[2] !== '--now') {
    await pool.query(schema)
    await restore(process.argv[2])
  } else {
    await ready()
    const path = await backup(process.argv[2] === '--now')
    if (path) console.log('快照已保存', path)
  }
} finally {
  await pool.end()
}
