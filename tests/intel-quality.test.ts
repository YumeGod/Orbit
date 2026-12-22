import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { digest } from '../lib/intel/extract'
import { ingest } from '../lib/intel'
import { newRole } from '../lib/shared'
import type { Raw, Topic } from '../lib/types'

test('frontier — provisional AI labels, repeatable precision@20 (not a human acceptance benchmark)', (t) => {
  const samples = readFileSync(new URL('./fixtures/frontier.tsv', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((row) => row && !row.startsWith('#'))
    .map((row) => {
      const [label, title, text] = row.split('\t')
      assert.match(label, /^[01]$/)
      assert.ok(title && text)
      return { relevant: label === '1', title, text, id: digest(title) }
    })
  assert.ok(samples.length >= 100)
  assert.equal(new Set(samples.map((s) => s.id)).size, samples.length)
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
  // Equal source weight, authority and age for positive and negative samples.
  // Break ties by title hash, never by label or position in the TSV.
  const dt = new Date().toISOString()
  const raw: Raw[] = samples.map(({ id, title, text }) => ({
    url: 'https://example.org/' + id,
    title,
    text,
    trust: 'official',
    weight: 98,
    fetchedAt: dt,
    publishedAt: dt,
  }))
  const topics: Topic[] = ingest({ roles: [role], topics: [], drafts: [] }, raw, [role.id])
  const results = topics
    .map((t) => {
      const match = samples.find((s) => s.title === t.title)
      assert.ok(match)
      return { ...match, score: t.scores.frontier }
    })
    .sort((a, b) => b.score.value - a.score.value || a.id.localeCompare(b.id))
  const top = results.filter((i) => i.score.status === 'priority').slice(0, 20)
  const precision = top.filter((i) => i.relevant).length / 20
  t.diagnostic(
    samples.length +
      ' provisional labels, ' +
      results.length +
      ' topics, precision@20 = ' +
      Math.round(100 * precision) +
      '%',
  )
  assert.equal(top.length, 20)
  assert.ok(precision >= 0.8)
})
