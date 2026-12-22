import { randomUUID as uuid } from 'node:crypto'
import { z } from 'zod'
import { mutate, read, team, logs, pool, meta, versions, configured, sanitize, now } from './db'
import { services, roleOf, draftOf, costs, required } from './services'
import { trial, manual } from './intel/index'
import { draw, compileRole } from './studio/index'
import { disconnect, syncDraft } from './delivery/accounts'
import { localMode, Denied, manageTeam } from './access'
import {
  checkSource,
  receive,
  produce,
  compose,
  editDraft,
  review,
  report,
  refreshScore,
  invalidate,
  syncIntervals,
} from './operations'
import { roleSchema, sourceSchema, settingsSchema, format, trust } from './validation'
import type { Member, Board } from './shared'
import type { Draft } from './types'
import { locked } from './shared'
export async function board(user: Member): Promise<Board> {
  const w = await read()
  const [members, history, local, usage, worker, accounts] = await Promise.all([
    user.access === 'admin' ? team() : [],
    logs(),
    localMode(),
    costs(w.roles),
    meta('worker'),
    pool.query('select role, username from accounts'),
  ])
  const connections = Object.fromEntries(accounts.rows.map((x) => [x.role, x.username]))
  w.roles.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.name.localeCompare(b.name))
  return {
    ...w,
    settings: sanitize(w.settings),
    user,
    team: members,
    local,
    connections,
    configured: configured(w.settings),
    costs: usage,
    logs: history,
    worker,
  }
}
const ids = z.array(z.string().max(80)).min(1).max(50)
const onlyAdmin = [
  'confirmEvidence',
  'runRole',
  'team',
  'settings',
  'disconnect',
  'role',
  'source',
  'removeSource',
  'applyReport',
  'resolve',
  'sync',
  'roleActive',
]
const editActions = ['edit', 'draw', 'manual', 'compose', 'compile', 'trial', 'check', 'submit']
const reviewActions = ['schedule', 'reject', 'approve', 'pauseDraft', 'pause']
export function authorize(user: Member, action: string) {
  if (user.access === 'admin') return
  if (
    onlyAdmin.includes(action) ||
    ['upload', 'connect'].includes(action) ||
    (editActions.includes(action) && user.access !== 'editor') ||
    (reviewActions.includes(action) && user.access !== 'reviewer')
  )
    throw new Denied('当前成员没有此操作权限')
}
export async function command(user: Member, action: string, b: Record<string, unknown>) {
  authorize(user, action)
  const who = user.name,
    id = String(b.id || '')
  if (action === 'team') return manageTeam(user, b)
  if (action === 'versions') return versions(id)
  if (action === 'settings') {
    const input = settingsSchema.parse(b)
    return mutate(who, (w, tx) => {
      for (const key of ['openai', 'tavily', 'xClientId', 'xClientSecret'] as const)
        if (input[key] === undefined || input[key] === '') delete input[key]
        else if (input[key] === '__clear__') input[key] = ''
      Object.assign(w.settings, input)
      tx.log('设置', '更新模型、服务与预算设置')
    })
  }
  if (action === 'pause')
    return mutate(who, (w, tx) => {
      w.settings.paused = z.boolean().parse(b.paused)
      tx.log('发布', w.settings.paused ? '全局发布已暂停' : '已恢复全局发布')
    })
  if (action === 'compile') {
    const w = await read()
    return compileRole(z.string().parse(b.prompt), services(w.settings, id, who))
  }
  if (action === 'trial') return trial(roleSchema.parse(b.role), (await read()).topics)
  if (action === 'role' || action === 'roleActive') {
    return mutate(who, (w, tx) => {
      if (action === 'roleActive') {
        const r = roleOf(w, id)
        r.active = z.boolean().parse(b.active)
        syncIntervals(w)
        tx.log('角色', r.name + (r.active ? ' 已恢复' : ' 已暂停'), r.id)
        return r.id
      }
      const r = roleSchema.parse(b.role)
      const prev = r.id ? roleOf(w, r.id) : null
      if (r.mode === 'auto' && !r.automatedLabel) throw Error('启用自动发布前，请确认自动化标签及管理者关联')
      r.id = prev?.id || uuid()
      r.createdAt = prev?.createdAt || now()
      if (prev) {
        if (b.basePrompt !== undefined && prev.prompt !== b.basePrompt)
          throw Error('角色策略已有变化，请重新打开')
        if (
          b.baseMemory !== undefined &&
          JSON.stringify(b.baseMemory) !== JSON.stringify(prev.memory) &&
          JSON.stringify(b.baseMemory) === JSON.stringify(r.memory)
        )
          r.memory = prev.memory
        Object.assign(prev, r)
        for (const d of w.drafts)
          if (d.roleId === r.id && !locked(d) && d.approvedRevision)
            invalidate(d, '角色策略已更新，请重新审核')
      } else w.roles.push(r)
      if (b.sourceIds !== undefined) {
        const selected = z.array(z.string()).parse(b.sourceIds)
        for (const s of w.sources) {
          if (selected.includes(s.id) && !s.roleIds.includes(r.id)) {
            s.roleIds.push(r.id)
            s.active = true
          }
          if (!selected.includes(s.id) && s.roleIds.includes(r.id)) {
            s.roleIds = s.roleIds.filter((x) => x !== r.id)
            if (!s.roleIds.length) s.active = false
          }
        }
      }
      syncIntervals(w)
      refreshScore(w, r)
      tx.version(r)
      tx.log('角色', (prev ? '调整' : '创建') + '运营角色 ' + r.name, r.id)
      return r.id
    })
  }
  if (action === 'source') {
    const next = sourceSchema.parse(b.source)
    if (next.type === 'search') next.trust = 'unknown'
    return mutate(who, (w, tx) => {
      next.roleIds.forEach((id) => roleOf(w, id))
      const prev = next.id ? required(w.sources.find((s) => s.id === next.id)) : null
      next.id = next.id || uuid()
      if (prev) Object.assign(prev, next, { lastHash: undefined, lastCheck: undefined, error: undefined })
      else w.sources.push(next)
      syncIntervals(w)
      for (const r of w.roles.filter((r) => next.roleIds.includes(r.id))) refreshScore(w, r)
      tx.log('信源', '保存信源 ' + next.name, undefined, next.id)
      return next.id
    })
  }
  if (action === 'removeSource')
    return mutate(who, (w, tx) => {
      const s = required(w.sources.find((s) => s.id === id))
      w.sources = w.sources.filter((x) => x !== s)
      tx.log('信源', '移除监控，保留历史证据 · ' + s.name)
    })
  if (action === 'check') return checkSource(id, who)
  if (action === 'runRole') {
    await produce(id)
    return
  }
  if (action === 'manual') {
    const selected = ids.parse(b.roleIds)
    const raw = await manual(
      z.string().min(1).max(100000).parse(b.input),
      z.string().max(200).optional().parse(b.title),
    )
    raw.trust = user.access === 'admin' ? trust.parse(b.trust) : 'media'
    const topic = await mutate(who, (w, tx) => {
      selected.forEach((id) => roleOf(w, id))
      const result =
        receive(w, tx, [raw], selected)[0] ||
        w.topics.find((t) => t.evidence.some((r) => (r.url ? raw.url === r.url : r.text === raw.text)))?.id
      tx.log('采集', '手动添加 · ' + raw.title, selected[0], result)
      return required(result, '没有提取到素材')
    })
    if (b.create) {
      const results = await Promise.allSettled(
        selected.map((r) => compose(who, r, [topic], format.parse(b.format))),
      )
      return {
        topic,
        drafts: results.flatMap((x) => (x.status === 'fulfilled' ? [x.value] : [])),
        failures: results.flatMap((x) => (x.status === 'rejected' ? [x.reason.message] : [])),
      }
    }
    for (const r of selected) await produce(r, [topic], true)
    return { topic }
  }
  if (action === 'confirmEvidence') {
    const trustLevel = z.enum(['official', 'media']).parse(b.trust)
    const url = z.string().url().parse(b.url)
    return mutate(who, (w, tx) => {
      const t = required(w.topics.find((t) => t.id === id))
      if (t.updatedAt !== b.updatedAt || t.conflicts.length) throw Error('证据已变化或存在冲突，请重新核实')
      const e = required(t.evidence.find((e) => e.url === url && e.trust === 'unknown'))
      tx.version(t)
      receive(w, tx, [{ ...e, trust: trustLevel, weight: 100 }], Object.keys(t.scores))
      tx.log(
        '核实',
        (trustLevel === 'official' ? '确认一手来源' : '确认可信二手来源') + ' · ' + e.url,
        undefined,
        id,
      )
    })
  }
  if (action === 'resolve') {
    const reason = z.string().trim().min(4).max(1000).parse(b.reason),
      url = z.string().url().parse(b.url)
    return mutate(who, (w, tx) => {
      const t = required(w.topics.find((t) => t.id === id)),
        raw = required(t.evidence.find((e) => e.url === url))
      if (raw.trust !== 'official' || t.conflicts.some((c) => c.includes('指令')))
        throw Error('需要官方证据，含可疑指令的素材无法解除限制')
      tx.version(t)
      t.title = String(raw.displayTitle || raw.title)
      t.summary = String(raw.displaySummary || raw.text.slice(0, 280))
      t.facts = t.facts.filter((f) => f.urls.includes(url))
      t.evidence = [raw]
      t.conflicts = []
      t.verification = 'verified'
      t.updatedAt = now()
      for (const r of w.roles) if (t.scores[r.id]) refreshScore(w, r)
      for (const d of w.drafts)
        if (d.topicIds.includes(t.id) && !locked(d)) invalidate(d, '已选择官方依据，请核对并重新保存')
      tx.log('核实', '基于 ' + url + ' 解决冲突 · ' + reason, undefined, t.id)
    })
  }
  if (action === 'compose') {
    const roleId = z.string().parse(b.roleId)
    return compose(who, roleId, ids.max(12).parse(b.topicIds), format.parse(b.format))
  }
  if (action === 'edit') return editDraft(user, id, Number(b.revision), b.content as Draft)
  if (action === 'draw') {
    const w = await read(),
      d = draftOf(w, id),
      r = roleOf(w, d.roleId)
    if (locked(d) || d.revision !== b.revision) throw Error('稿件已锁定或版本已更新')
    const slide = z
      .object({ title: z.string().max(500), text: z.string().max(12000), alt: z.string().optional() })
      .parse(b.slide || d.slides[Number(b.index)])
    return draw(r, { ...slide, alt: slide.alt || '' }, services(w.settings, r.id, who))
  }
  if (['approve', 'reject', 'pauseDraft', 'schedule', 'submit'].includes(action)) {
    const items = z
      .array(z.object({ id: z.string(), revision: z.number().int() }))
      .min(1)
      .max(100)
      .parse(b.items)
    return review(
      user,
      action,
      items,
      z.string().max(500).optional().parse(b.reason),
      z.string().optional().parse(b.at),
    )
  }
  if (action === 'disconnect') return disconnect(id)
  if (action === 'sync') return syncDraft(id)
  if (action === 'report') return report(id, true)
  if (action === 'applyReport') {
    return mutate(who, (w, tx) => {
      const rep = required(w.reports.find((r) => r.id === id))
      if (rep.applied) throw Error('已应用')
      const r = roleOf(w, rep.roleId)
      r.style = (r.style + '\n' + rep.suggestion).slice(0, 12000)
      tx.version(r)
      rep.applied = true
      tx.log('复盘', r.name + ' 已采纳写作建议', r.id)
    })
  }
  throw Error('未知操作')
}
