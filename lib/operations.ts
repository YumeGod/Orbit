import { randomUUID as uuid } from 'node:crypto'
import { DateTime } from 'luxon'
import { write, checks, draw } from './studio/index'
import { screen } from './intel/screen'
import { collect, score, ingest } from './intel/index'
import { allowedNow, nextSlot } from './delivery/index'
import { accountId } from './delivery/accounts'
import { read, mutate, now, log, type Workspace, type TX } from './db'
import { services, roleOf, topicsOf, draftOf, required } from './services'
import { locked, isX, dateKey, rankTopics, formats, presets, type Member } from './shared'
import type { Role, Format, Topic, Draft, Content, Raw } from './types'
import { editSchema } from './validation'
export const brief = (e: unknown) => (e instanceof Error ? e.message.slice(0, 300) : '操作失败')
export function remember(r: Role, message: string) {
  r.memory = [message.slice(0, 800), ...r.memory].slice(0, 50)
}
export function syncIntervals(w: Workspace) {
  for (const s of w.sources)
    if (s.autoFrequency !== false) {
      const choices = w.roles
        .filter((r) => r.active && s.roleIds.includes(r.id))
        .flatMap((r) => r.rhythms.map((p) => presets[p][s.type === 'search' ? 1 : 0]))
      if (choices.length) s.frequencyMinutes = Math.min(...choices)
    }
}
export function refreshScore(w: Workspace, r: Role) {
  for (const t of w.topics)
    if (
      t.scores[r.id] ||
      t.evidence.some((e) => w.sources.some((s) => s.id === e.sourceId && s.roleIds.includes(r.id)))
    )
      t.scores[r.id] = score(r, t, w.topics)
}
export function invalidate(d: Draft, reason: string) {
  if (locked(d)) return
  d.approvedAt = undefined
  d.approvedRevision = undefined
  d.scheduledAt = undefined
  d.auto = false
  d.xUserId = undefined
  d.error = reason
  d.status = 'review'
}
export function receive(w: Workspace, tx: TX, items: Raw[], roleIds: string[]) {
  const before = new Map(w.topics.map((t) => [t.id, t.updatedAt]))
  const affected = ingest(w, items, roleIds)
  for (const topic of affected) {
    if (!before.has(topic.id) || topic.updatedAt === before.get(topic.id)) continue
    for (const d of w.drafts.filter((d) => d.topicIds.includes(topic.id))) {
      if (d.status === 'published')
        tx.log('提醒', '已发布选题有新证据，请检查是否需要跟进或更正 · ' + topic.title, d.roleId, d.id)
      else if (d.approvedRevision || d.auto) invalidate(d, '证据更新，请重新审核')
      if (!locked(d)) d.checks = checks(roleOf(w, d.roleId), topicsOf(w, d.topicIds), d, d.format)
    }
  }
  return affected.map((t) => t.id)
}
export async function checkSource(id: string, actor: string, auto = false) {
  const w = await read(),
    s = required(w.sources.find((s) => s.id === id))
  if (auto && !s.active) return []
  const targets = s.roleIds
    .map((id) => w.roles.find((r) => r.id === id))
    .filter((r): r is Role => !!r && (!auto || (r.active && allowedNow(r))))
  if (!targets.length) {
    if (auto) return []
    throw Error('请先分配角色')
  }
  const r = targets[0]
  try {
    const result = await collect(s, r, services(w.settings, r.id, actor))
    const fresh = result.items.filter(
      (x) =>
        !w.topics.some((t) =>
          t.evidence.some((e) => e.url === x.url && e.title === x.title && e.text === x.text),
        ),
    )
    if (w.settings.openai && fresh.length) {
      for (const target of targets) {
        try {
          await screen(fresh, target, services(w.settings, target.id, actor))
        } catch (e) {
          await log(actor, '提醒', target.name + ' 初筛未完成，保留规则分 · ' + brief(e), target.id)
        }
      }
    }
    const ids = await mutate(actor, (state, tx) => {
      const source = required(state.sources.find((x) => x.id === s.id))
      if (JSON.stringify(source) !== JSON.stringify(s)) return []
      const ids = receive(state, tx, result.items, source.roleIds)
      Object.assign(source, {
        lastCheck: now(),
        error: '',
        lastHash: result.hash,
        recommendations: result.recommendations,
        count: result.items.length,
      })
      if (!auto || ids.length)
        tx.log('采集', s.name + ' · 检查完成，关联 ' + ids.length + ' 个事件', r.id, s.id)
      return ids
    })
    for (const role of targets) await produce(role.id, ids, true)
    return ids
  } catch (e) {
    await mutate(actor, (state, tx) => {
      const source = state.sources.find((x) => x.id === id)
      if (source) {
        source.error = brief(e)
        source.lastCheck = now()
        tx.log('异常', s.name + ' · ' + source.error, r.id, id)
      }
    })
    throw e
  }
}
const today = (w: Workspace, r: Role) =>
  w.drafts.filter(
    (d) => d.roleId === r.id && dateKey(d.createdAt, r.timezone) === dateKey(new Date(), r.timezone),
  )
function eligible(w: Workspace, r: Role, topics: Topic[], format: Format, digest: boolean) {
  const made = today(w, r)
  if (!r.active || !allowedNow(r) || made.length >= r.dailyLimit || (digest && made.some((d) => d.digest)))
    return false
  return topics.every((t) => {
    if (
      t.evidence.every(
        (e) =>
          e.sourceId && !w.sources.some((s) => s.id === e.sourceId && s.active && s.roleIds.includes(r.id)),
      )
    )
      return false
    const rank = score(r, t, w.topics)
    if (
      !['verified', 'secondary'].includes(t.verification) ||
      (rank.status !== 'priority' && !(t.verification === 'secondary' && rank.status === 'candidate'))
    )
      return false
    return (
      digest ||
      !w.drafts.some(
        (d) => d.roleId === r.id && d.topicIds.includes(t.id) && d.format === format && !d.digest,
      )
    )
  })
}
async function plan(w: Workspace, tx: TX, d: Draft, r: Role, at?: string) {
  if (!isX(d.format) || r.mode === 'create' || !r.channels.includes(d.format))
    throw Error('当前角色或格式仅支持导出，请检查发布渠道')
  if (!r.active || w.settings.paused) throw Error('请先恢复角色及全局发布')
  const account = await accountId(tx.client, r.id)
  if (!account) throw Error('请在系统设置中先绑定该角色的 X 账号')
  if (
    d.checks.length ||
    topicsOf(w, d.topicIds).some((t) => ['conflict', 'unverified'].includes(t.verification))
  )
    throw Error('发布前请先核实证据并修正检查问题')
  const start = at ? new Date(at) : new Date(Date.now() + 60000)
  if (!Number.isFinite(start.getTime()) || start.getTime() < Date.now() - 10000)
    throw Error('请选择未来的时间')
  const slot = nextSlot(
    r,
    w.drafts.filter((x) => x.id !== d.id),
    start,
  )
  if (at && Math.abs(Date.parse(slot) - start.valueOf()) >= 60000)
    throw Error(
      '不在可用时段内，建议选择 ' +
        DateTime.fromISO(slot, { zone: r.timezone }).toFormat('MM-dd HH:mm') +
        ' (' +
        r.timezone +
        ')',
    )
  d.scheduledAt = slot
  d.xUserId = account
  d.status = 'scheduled'
  d.error = undefined
}
export async function compose(
  actor: string,
  roleId: string,
  topicIds: string[],
  format: Format,
  automatic = false,
  digest = false,
) {
  const w = await read(),
    r = roleOf(w, roleId),
    topics = topicsOf(w, topicIds)
  if (
    !topics.length ||
    topics.length > 12 ||
    topics.some((t) => !t.scores[r.id] || t.scores[r.id].status === 'excluded' || t.conflicts.length)
  )
    throw Error('该角色未关联选题、命中排除规则或证据冲突')
  if (automatic && !eligible(w, r, topics, format, digest)) return
  const srv = services(w.settings, r.id, actor)
  const content = await write(r, topics, format, srv)
  if (r.imagePolicy && r.imagePolicy !== 'template' && content.slides.length && !content.checks.length) {
    for (const slide of content.slides.slice(0, r.imagePolicy === 'all' ? 6 : 1)) {
      try {
        slide.image = await draw(r, slide, srv)
      } catch (e) {
        content.checks.push('配图未完成，已保留模板。请检查后重新保存 · ' + brief(e))
        break
      }
    }
  }
  return mutate(actor, async (state, tx) => {
    const role = roleOf(state, roleId),
      current = topicsOf(state, topicIds)
    if (
      current.some((t, i) => t.updatedAt !== topics[i].updatedAt) ||
      JSON.stringify({ ...role, memory: [] }) !== JSON.stringify({ ...r, memory: [] })
    )
      throw Error('选题或策略已更新，请重新生成')
    if (automatic && !eligible(state, role, current, format, digest)) return
    const secondary = topics.some((t) => t.verification === 'secondary')
    const d: Draft = {
      ...content,
      generator: w.settings.openai ? w.settings.model : '本地模板',
      checks: [...new Set([...content.checks, ...checks(role, current, content, format)])],
      roleId,
      id: uuid(),
      topicIds,
      format,
      createdAt: now(),
      updatedAt: now(),
      revision: 1,
      status: role.mode === 'create' && !secondary ? 'draft' : 'review',
      digest,
      roleSnapshot: structuredClone(r),
    }
    if (
      automatic &&
      !secondary &&
      role.mode === 'auto' &&
      role.automatedLabel &&
      isX(format) &&
      !d.checks.length &&
      w.settings.openai &&
      current.every(
        (t) =>
          t.verification === 'verified' &&
          t.scores[roleId]?.status === 'priority' &&
          t.evidence.every(
            (e) =>
              e.trust === 'official' &&
              e.sourceId &&
              state.sources.some(
                (s) =>
                  s.id === e.sourceId && s.active && s.roleIds.includes(roleId) && s.trust === 'official',
              ),
          ),
      )
    ) {
      d.auto = true
      d.approvedRevision = d.revision
      try {
        await plan(state, tx, d, role)
      } catch (e) {
        invalidate(d, brief(e))
      }
    }
    state.drafts.push(d)
    tx.version(d)
    tx.log('创作', r.name + ' 生成' + formats[format] + ' · ' + d.title, roleId, d.id)
    return d.id
  })
}
export async function produce(roleId: string, ids?: string[], secondaryOnly = false) {
  const w = await read(),
    r = roleOf(w, roleId)
  if (!r.active || !allowedNow(r) || today(w, r).length >= r.dailyLimit) return
  const ranked = rankTopics(
    w.topics.filter((t) => !ids || ids.includes(t.id)),
    r.id,
  )
  const create = async (ts: Topic[], f: Format, digest = false) => {
    try {
      return await compose(
        'Orbit',
        r.id,
        ts.map((t) => t.id),
        f,
        true,
        digest,
      )
    } catch (e) {
      await log('Orbit', '异常', r.name + ' 创作暂停 · ' + brief(e), r.id)
      return 'error'
    }
  }
  if (!secondaryOnly && r.rhythms.includes('daily') && !today(w, r).some((d) => d.digest)) {
    const pool = ranked
      .filter(
        (t) =>
          Date.now() - Date.parse(t.evidence[0]?.publishedAt || t.createdAt) < 86400000 &&
          eligible(w, r, [t], r.channels[0], true),
      )
      .slice(0, 6)
    if (pool.length && (await create(pool, r.channels[0], true)) === 'error') return
  }
  if (!secondaryOnly && !r.rhythms.some((p) => p !== 'daily')) return
  let n = today(w, r).length
  for (const t of ranked) {
    if (secondaryOnly && t.verification !== 'secondary') continue
    for (const f of r.channels) {
      if (n >= r.dailyLimit) return
      if (!eligible(w, r, [t], f, false)) continue
      const id = await create([t], f)
      if (id === 'error') return
      if (id) n++
    }
  }
}
export async function editDraft(user: Member, id: string, revision: number, content: Content) {
  const patch = editSchema.parse(content)
  return mutate(user.name, (w, tx) => {
    const d = draftOf(w, id),
      r = roleOf(w, d.roleId)
    if (locked(d) || d.revision !== revision) throw Error('稿件已锁定或有新版本，请刷新')
    if (d.title !== patch.title) remember(r, '改标题：' + d.title + ' → ' + patch.title)
    const removed = d.body
      .split(/[。！？\n]/)
      .filter((line) => line.trim().length >= 6 && !patch.body.includes(line))
      .slice(0, 2)
    if (removed.length) remember(r, '删去表达：' + removed.join(' / ').slice(0, 180))
    Object.assign(d, patch, {
      citations: undefined,
      updatedAt: now(),
      revision: d.revision + 1,
      roleSnapshot: structuredClone(r),
    })
    invalidate(d, '')
    d.checks = checks(r, topicsOf(w, d.topicIds), d, d.format)
    tx.version(d)
    tx.log('编辑', '保存第 ' + d.revision + ' 版 · ' + d.title, r.id, d.id)
  })
}
export async function review(
  user: Member,
  action: string,
  items: { id: string; revision: number }[],
  reason = '',
  at?: string,
) {
  return mutate(user.name, async (w, tx) => {
    for (const item of items) {
      const d = draftOf(w, item.id),
        r = roleOf(w, d.roleId)
      if (locked(d) || d.revision !== item.revision) throw Error('稿件不可操作或内容已变化，请刷新')
      if (action === 'approve') {
        if (!['draft', 'review', 'rejected', 'paused', 'failed'].includes(d.status))
          throw Error('稿件状态已更新')
        const problems = [...d.checks, ...checks(r, topicsOf(w, d.topicIds), d, d.format)]
        if (problems.length) throw Error(problems[0])
        d.approvedAt = now()
        d.approvedRevision = d.revision
        d.auto = false
        d.status = 'approved'
        d.error = undefined
        d.scheduledAt = undefined
        remember(
          r,
          '采用：' +
            d.title +
            ' · ' +
            d.angle +
            (d.slides.length ? ' · 保留配图 ' + d.slides.length + ' 张' : ''),
        )
      } else if (action === 'reject') {
        invalidate(d, reason || '请修改后重新送审')
        d.status = 'rejected'
        remember(r, '退回：' + d.title + ' · ' + d.error)
      } else if (action === 'pauseDraft') {
        if (d.status !== 'scheduled') throw Error('仅可暂停已排期稿件')
        d.status = 'paused'
      } else if (action === 'schedule') {
        if (!['approved', 'paused', 'scheduled'].includes(d.status) || d.approvedRevision !== d.revision)
          throw Error('请先审核当前版本')
        await plan(w, tx, d, r, at)
      } else if (action === 'submit') invalidate(d, '')
      else throw Error('操作无效')
      tx.log(
        '审核',
        (
          { approve: '通过', reject: '退回', schedule: '排期', pauseDraft: '暂停', submit: '送审' } as Record<
            string,
            string
          >
        )[action] +
          ' · ' +
          d.title +
          (reason ? ' · ' + reason : ''),
        r.id,
        d.id,
      )
    }
  })
}
export async function report(roleId: string, force = false) {
  return mutate('Orbit', (w, tx) => {
    const r = roleOf(w, roleId),
      recent = (date: string) => Date.now() - Date.parse(date) < 7 * 86400000
    if (!force && (recent(r.createdAt) || w.reports.some((v) => v.roleId === roleId && recent(v.date))))
      return
    const a = w.drafts.filter((d) => d.roleId === roleId && recent(d.createdAt))
    const adopted = a.filter((d) => !!d.approvedAt || !!d.publishedAt)
    const rejects = a.filter((d) => d.status === 'rejected')
    const popular = a
      .filter((d) => d.metrics && d.status === 'published')
      .map((d) => ({
        d,
        n: ['like_count', 'reply_count', 'retweet_count', 'repost_count'].reduce(
          (v, k) => v + (d.metrics?.[k] || 0),
          0,
        ),
      }))
      .sort((a, b) => b.n - a.n)[0]
    const suggestion = popular?.n
      ? '本周互动最多的角度为「' + popular.d.angle + '」，下周沿用这个角度跟进读者问题。'
      : rejects.length
        ? '编辑时优先检查这些退回原因：' +
          rejects
            .map((d) => d.error)
            .filter(Boolean)
            .slice(0, 3)
            .join('、')
        : adopted.length
          ? '参考近期采纳角度：' + [...new Set(adopted.map((d) => d.angle))].slice(0, 2).join('、')
          : '优先说明一项可直接验证的变化，附一手资料与读者可执行的下一步。'
    const summary =
      '过去 7 天生成 ' +
      a.length +
      ' 篇，采纳 ' +
      adopted.length +
      ' 篇，退回 ' +
      rejects.length +
      ' 篇，发布 ' +
      a.filter((d) => d.publishedAt).length +
      ' 篇。' +
      (popular?.n ? '「' + popular.d.title + '」获得 ' + popular.n + ' 次互动。' : '')
    w.reports.push({ id: uuid(), roleId, date: now(), summary, suggestion: suggestion.slice(0, 650) })
    tx.log('复盘', r.name + ' · ' + summary, r.id)
  })
}
