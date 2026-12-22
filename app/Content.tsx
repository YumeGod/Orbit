import { useState } from 'react'
import {
  Check,
  ChevronRight,
  FilePenLine,
  Plus,
  RotateCcw,
  ChevronLeft,
  Sparkles,
  ArrowRight,
} from 'lucide-react'
import type { UI, Pane } from './ui'
import type { Draft, Format } from '../lib/types'
import { formats, statuses, scoreFor, rankTopics, dateKey, verify } from '../lib/shared'
import { RolePick, Field, Empty, Filter, Tabs, toggle, time, Loading } from './common'
export function Create({ ui, pane }: { ui: UI; pane: Pane }) {
  const w = ui.data
  const [rid, role] = useState(pane.roleId || w.roles[0]?.id),
    [format, set] = useState<Format>(
      pane.format || w.roles.find((r) => r.id === (pane.roleId || w.roles[0]?.id))?.channels[0] || 'short',
    ),
    [chosen, pick] = useState(pane.topicIds || []),
    [q, search] = useState('')
  const topics = rankTopics(w.topics, rid).filter(
    (t) => t.scores[rid]?.status !== 'excluded' && !t.conflicts.length,
  )
  const selected = chosen.filter((id) => topics.find((t) => t.id === id))
  const submit = () =>
    ui
      .run<string>('compose', { roleId: rid, topicIds: selected, format }, '已生成稿件')
      .then((id) => ui.open({ kind: 'draft', id }))
      .catch(() => {})
  return (
    <div className="stack">
      <div className="grid2">
        <Field label="运营角色">
          <RolePick
            data={w}
            all={false}
            id={rid}
            onChange={(id) => {
              role(id)
              set(w.roles.find((r) => r.id === id)!.channels[0])
            }}
          />
        </Field>
        <Field label="内容格式">
          <select value={format} onChange={(e) => set(e.target.value as Format)}>
            {Object.entries(formats).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="between">
        <h3>选择情报 · 已选 {selected.length}</h3>
        <button className="link" onClick={() => ui.open({ kind: 'manual' })}>
          <Plus size={15} />
          添加素材
        </button>
      </div>
      <Filter value={q} onChange={search} placeholder="查找可用选题，多选可生成合集" />
      <div className="panel choices">
        {topics
          .filter((t) => t.title.toLowerCase().includes(q.toLowerCase()))
          .map((t) => (
            <label className="choice" key={t.id}>
              <input
                type="checkbox"
                checked={selected.includes(t.id)}
                onChange={() => pick(toggle(selected, t.id))}
              />
              <span className="grow">
                {t.title}
                <small>
                  {verify[t.verification]} · {scoreFor(t, rid).value} 分
                </small>
              </span>
            </label>
          ))}
        {!topics.length && <Empty>该角色暂无可用情报，请先关联信源或添加素材。</Empty>}
      </div>
      {selected.length < chosen.length && <div className="hint warn">部分选题未关联该角色或已被排除。</div>}
      <div className="between">
        <span className="hint">
          {w.configured.includes('openai') ? w.settings.model : '本地模板 · 未配置 AI 密钥'}
        </span>
        <button
          className="btn primary"
          onClick={submit}
          disabled={ui.busy || !selected.length || selected.length > 12}
        >
          {ui.busy ? <Loading /> : <Sparkles size={16} />}生成稿件
        </button>
      </div>
    </div>
  )
}
export function ContentList({ ui, review = false }: { ui: UI; review?: boolean }) {
  const w = ui.data
  const [rid, role] = useState(''),
    [tab, set] = useState(review ? 'review' : 'all'),
    [q, search] = useState(''),
    [chosen, pick] = useState<string[]>([])
  const display = w.drafts.filter(
    (d) =>
      (!rid || rid === d.roleId) &&
      (tab === 'all' || (tab === 'issues' && d.checks.length) || tab === d.status) &&
      (d.title + d.body).toLowerCase().includes(q.toLowerCase()),
  )
  const items = display.filter((d) => chosen.includes(d.id)).map(({ id, revision }) => ({ id, revision }))
  const act = (action: string) => {
    const reason = action === 'reject' ? prompt('退回原因，将记录在角色记忆中') : undefined
    if (reason === null) return
    ui.run(action, { items, reason }, action === 'approve' ? '已通过，尚未发布' : '已退回')
      .then(() => pick([]))
      .catch(() => {})
  }
  const selectable = review && ui.canReview && tab === 'review'
  return (
    <div className="stack">
      <div className="between filters">
        <Tabs
          items={
            review
              ? { review: '待审核', approved: '已通过', rejected: '已退回', issues: '检查异常' }
              : {
                  all: '全部',
                  draft: '草稿',
                  review: '待审核',
                  approved: '已通过',
                  scheduled: '已排期',
                  published: '已发布',
                }
          }
          value={tab}
          change={(v) => {
            set(v)
            pick([])
          }}
        />
        <div className="row">
          <RolePick id={rid} data={w} onChange={role} />
          <Filter placeholder="搜索稿件" value={q} onChange={search} />
        </div>
      </div>
      <div className="panel">
        {selectable && display.length > 0 && (
          <div className="between batch">
            <label className="row">
              <input
                type="checkbox"
                checked={items.length === display.length}
                onChange={() => pick(items.length === display.length ? [] : display.map((d) => d.id))}
              />
              全选 · 已选 {items.length}
            </label>
            <div className="row">
              <button className="btn small" disabled={!items.length || ui.busy} onClick={() => act('reject')}>
                <RotateCcw size={14} />
                退回
              </button>
              <button
                className="btn small primary"
                disabled={!items.length || ui.busy}
                onClick={() => act('approve')}
              >
                <Check size={15} />
                通过审核
              </button>
            </div>
          </div>
        )}
        {display.map((d) => {
          const r = w.roles.find((r) => r.id === d.roleId)!
          return (
            <div className="draftRow" key={d.id}>
              {selectable && (
                <input
                  type="checkbox"
                  aria-label={'选择' + d.title}
                  checked={chosen.includes(d.id)}
                  onChange={() => pick(toggle(chosen, d.id))}
                />
              )}
              <button className="row grow draftBtn" onClick={() => ui.open({ kind: 'draft', id: d.id })}>
                {d.slides.length ? (
                  <img
                    src={'/api/export?kind=jpg&id=' + d.id + '&index=0&v=' + d.revision}
                    loading="lazy"
                    className="thumb"
                    alt=""
                  />
                ) : (
                  <span className="thumb" style={{ color: r.color }}>
                    <FilePenLine size={22} />
                  </span>
                )}
                <span className="grow">
                  <strong>{d.title}</strong>
                  <small className="draftMeta">
                    {r.name} · {formats[d.format]} · {time(d.updatedAt)}
                    {d.checks.length > 0 && <span className="warn"> · {d.checks.length} 项待检查</span>}
                  </small>
                  {review && <span className="summary">{d.body}</span>}
                </span>
                <span className={'tag ' + d.status}>{statuses[d.status]}</span>
                <ChevronRight size={16} className="muted" />
              </button>
            </div>
          )
        })}
        {!display.length && (
          <Empty
            action={
              ui.canEdit && (
                <button className="btn" onClick={() => ui.open({ kind: 'create' })}>
                  开始创作 <ArrowRight size={15} />
                </button>
              )
            }
          >
            这里暂时没有稿件
          </Empty>
        )}
      </div>
    </div>
  )
}
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
export function Calendar({ ui }: { ui: UI }) {
  const [offset, move] = useState(0),
    [id, role] = useState('')
  const date = new Date(),
    start = new Date(date.getFullYear(), date.getMonth() + offset, 1)
  const days = Array.from(
    { length: 42 },
    (_, i) => new Date(start.getFullYear(), start.getMonth(), 1 + i - ((start.getDay() + 6) % 7)),
  )
  const list = ui.data.drafts.filter((d) => !id || d.roleId === id)
  const queue = list.filter((d) => ['approved', 'paused', 'failed', 'uncertain'].includes(d.status))
  const drop = (day: Date, key: string) => {
    const d = list.find((x) => x.id === key)
    if (!d || !ui.canReview) return
    const when = new Date(d.scheduledAt || Date.now() + 3600000)
    const t = prompt('指定时间（本机时区，HH:mm）', when.toTimeString().slice(0, 5))
    if (!t) return
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) return ui.notice('请输入有效的时间')
    const at = new Date(day)
    at.setHours(+t.slice(0, 2), +t.slice(-2), 0, 0)
    if (!confirm('确认排期到 ' + at.toLocaleString('zh-CN') + '？到时将向绑定的 X 账号发帖。')) return
    ui.run('schedule', { items: [{ id: d.id, revision: d.revision }], at: at.toISOString() }, '已排期').catch(
      () => {},
    )
  }
  const render = (d: Draft) => (
    <button
      className={'calItem ' + d.status}
      key={d.id}
      draggable={ui.canReview && ['approved', 'paused', 'scheduled'].includes(d.status)}
      onDragStart={(e) => e.dataTransfer.setData('text/plain', d.id)}
      title={d.title}
      onClick={() => ui.open({ kind: 'draft', id: d.id })}
    >
      {d.publishedAt || d.scheduledAt
        ? new Date((d.publishedAt || d.scheduledAt)!).toTimeString().slice(0, 5) + ' '
        : ''}
      {d.title}
    </button>
  )
  return (
    <div className="stack">
      <div className="between filters">
        <div className="row">
          <h2>
            {start.getFullYear()} 年 {start.getMonth() + 1} 月
          </h2>
          <button aria-label="上个月" className="icon" onClick={() => move(offset - 1)}>
            <ChevronLeft />
          </button>
          <button className="btn small" onClick={() => move(0)}>
            今天
          </button>
          <button aria-label="下个月" className="icon" onClick={() => move(offset + 1)}>
            <ChevronRight />
          </button>
        </div>
        <RolePick data={ui.data} id={id} onChange={role} />
      </div>
      <div className="panel splitCalendar">
        <div className="calGrid">
          {'一二三四五六日'.split('').map((v) => (
            <label key={v}>周{v}</label>
          ))}
          {days.map((day) => {
            const key = dateKey(day, zone())
            return (
              <div
                key={key}
                className={
                  (day.getMonth() !== start.getMonth() ? 'pale ' : '') +
                  (key === dateKey(date, zone()) ? 'today' : '')
                }
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  drop(day, e.dataTransfer.getData('text/plain'))
                }}
              >
                <span>{day.getDate()}</span>
                {list
                  .filter(
                    (d) =>
                      ['scheduled', 'published', 'sending'].includes(d.status) &&
                      dateKey(d.publishedAt || d.scheduledAt || d.updatedAt, zone()) === key,
                  )
                  .map(render)}
              </div>
            )
          })}
        </div>
      </div>
      <div className="hint">
        按本机时区 {zone()} 显示。将已通过的 X 稿件拖到日期上排期，点击稿件可查看或暂停任务。
      </div>
      <div className="panel padded stack">
        <h3>待排期与需处理的稿件</h3>
        {queue.length ? (
          queue.map((d) => (
            <div className="row" key={d.id}>
              <span className="tag">{statuses[d.status]}</span>
              <span className="hint">{formats[d.format]}</span>
              {render(d)}
            </div>
          ))
        ) : (
          <div className="muted">没有待处理的稿件</div>
        )}
      </div>
    </div>
  )
}
