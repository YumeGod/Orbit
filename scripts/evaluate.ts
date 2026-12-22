import { createHash, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { newRole } from '../lib/shared'
import type { Raw } from '../lib/types'

const progress = '.orbit/human-labels.json'
const header = 'id\ttitle\texcerpt\tlabel'
const rubric =
  'AI Frontier · 面向中文独立开发者的全球 AI 开发工具情报\n1 = 有实际用途的编程模型、开发工具或开源项目更新。0 = 无关、传闻、广告或纯融资消息。'
const usage = `Orbit 人工盲评 · 合成选题
${rubric}
  npx tsx scripts/evaluate.ts label              在终端逐条标注，自动保存并续标
  npx tsx scripts/evaluate.ts score              评估 ${progress}
  npx tsx scripts/evaluate.ts export blind.tsv   随机导出空白表，不覆盖已有文件
  npx tsx scripts/evaluate.ts score blind.tsv    评估人工填写的 UTF-8 TSV
只填写 label 列，填 1、0 或留空。至少标注 100 条才计算 Precision@20。两种来源单独评估。`
type Labels = Record<string, 0 | 1>
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const samples = readFileSync(new URL('../tests/fixtures/frontier.tsv', import.meta.url), 'utf8')
  .split(/\r?\n/)
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => {
    // Discard the entire provisional label column. Bind answers to both fields
    // so edited fixtures cannot silently reuse another item's answer.
    const [, title, text] = line.split('\t')
    if (!title || !text) throw Error('测试集格式不正确')
    return { id: hash(title + '\t' + text), title, text }
  })
const byId = new Map(samples.map((s) => [s.id, s]))
if (byId.size !== samples.length) throw Error('测试集包含重复项')

function shuffled() {
  const items = samples.slice()
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[items[i], items[j]] = [items[j], items[i]]
  }
  return items
}

function load(): Labels {
  if (!existsSync(progress)) return {}
  const labels = JSON.parse(readFileSync(progress, 'utf8'))
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) throw Error('标注存档格式错误')
  for (const [id, value] of Object.entries(labels)) {
    if (!byId.has(id) || (value !== 0 && value !== 1))
      throw Error('存档含无效标注或测试集已变化，请检查 ' + progress)
  }
  return labels
}

function readTsv(file: string): Labels {
  const [first, ...rows] = readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
  if (first !== header) throw Error('请使用 export 导出的盲评表并保留表头')
  const labels: Labels = {}
  const seen = new Set<string>()
  rows.forEach((row, index) => {
    if (!row.trim()) return
    const [id, title, text, answer = '', ...extra] = row
      .split('\t')
      .map((cell) => cell.replace(/^"(.*)"$/, '$1').replaceAll('""', '"'))
    const item = byId.get(id)
    const value = answer.trim()
    if (
      !item ||
      seen.has(id) ||
      title !== item.title ||
      text !== item.text ||
      extra.length ||
      !/^[01]?$/.test(value)
    ) {
      throw Error('第 ' + (index + 2) + ' 行有重复、素材变化或标注错误，请只填写 label 列')
    }
    seen.add(id)
    if (value) labels[id] = value === '1' ? 1 : 0
  })
  return labels
}

async function label() {
  const labels = load()
  let count = Object.keys(labels).length
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  console.log(rubric + '\n输入 s 跳过，q 退出，每次作答后自动保存。')
  try {
    for (const item of shuffled()) {
      if (item.id in labels) continue
      console.log('\n已标注 ' + count + '/' + samples.length + '\n' + item.title + '\n' + item.text)
      let answer = ''
      while (!/^[01qs]$/.test(answer)) answer = (await rl.question('判断 [1/0/s/q] > ')).trim().toLowerCase()
      if (answer === 'q') break
      if (answer === 's') continue
      labels[item.id] = answer === '1' ? 1 : 0
      mkdirSync('.orbit', { recursive: true })
      const tmp = progress + '.' + process.pid + '.tmp'
      writeFileSync(tmp, JSON.stringify(labels, null, 2) + '\n', { mode: 0o600 })
      renameSync(tmp, progress)
      count++
    }
  } finally {
    rl.close()
  }
  console.log('已标注 ' + count + '/' + samples.length + ' 条。运行 score 查看结果。')
}

async function evaluate(labels: Labels) {
  const items = samples.filter((s) => s.id in labels).sort((a, b) => a.id.localeCompare(b.id))
  if (items.length < 100)
    throw Error('已标注 ' + items.length + ' 条，还需 ' + (100 - items.length) + ' 条才能评估。')
  // Match the test benchmark's role, age, trust, and deterministic tie-breaker.
  // Human answers only enter after the production pipeline has ranked the topics.
  const { ingest } = await import('../lib/intel')
  const role = {
    ...newRole(),
    id: 'frontier',
    positioning: '全球 AI 开发工具情报',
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
  }
  const now = new Date().toISOString()
  const raw: Raw[] = items.map(({ id, title, text }) => ({
    title,
    text,
    url: 'https://example.org/' + id,
    weight: 98,
    trust: 'official',
    fetchedAt: now,
    publishedAt: now,
  }))
  const topics = ingest({ roles: [role], topics: [], drafts: [] }, raw, [role.id])
  const top = topics
    .filter((t) => t.scores.frontier.status === 'priority')
    .sort(
      (a, b) =>
        b.scores.frontier.value - a.scores.frontier.value || hash(a.title).localeCompare(hash(b.title)),
    )
    .slice(0, 20)
  if (top.length < 20) throw Error('优先创作队列只有 ' + top.length + ' 条，无法计算 Precision@20。')
  const hits = top.filter((t) => labels[hash(t.title + '\t' + t.evidence[0].text)] === 1).length
  console.log(
    '已标注 ' +
      items.length +
      '/' +
      samples.length +
      ' 条 · Precision@20 = ' +
      hits +
      '/20 (' +
      hits * 5 +
      '%) · ' +
      (hits >= 16 ? '达到' : '未达到') +
      ' 80% 目标',
  )
}

async function main() {
  const [cmd, file, ...extra] = process.argv.slice(2)
  if (extra.length) return console.log(usage)
  if (cmd === 'label' && !file && process.stdin.isTTY && process.stdout.isTTY) return label()
  if (cmd === 'score') return evaluate(file ? readTsv(file) : load())
  if (cmd === 'export' && file) {
    const rows = shuffled().map((i) => [i.id, i.title, i.text, ''].join('\t'))
    writeFileSync(file, '\uFEFF' + [header, ...rows].join('\n') + '\n', { flag: 'wx' })
    console.log(rubric + '\n已导出 ' + rows.length + ' 条至 ' + file + '，请仅填写 label 列。')
    return
  }
  console.log(usage)
}

main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
