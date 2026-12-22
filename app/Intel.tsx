'use client'

import { useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArrowUpRight,
  CalendarClock,
  CircleAlert,
  CircleCheck,
  FileText,
  FileUp,
  Layers,
  PenLine,
  ShieldCheck,
  X,
} from 'lucide-react'
import type { Format, Raw, Role, Topic, Trust } from '../lib/types'
import { newSource, dims, formats, labels, rankTopics, scoreFor, statuses, verify } from '../lib/shared'
import { Avatar, Empty, Field, Filter, Loading, RolePick, Tabs, TopicLine, time, toggle } from './common'
import type { UI } from './ui'
import './intel.css'

const trustNames: Record<Trust, string> = { official: '官方 / 一手', media: '可信二手', unknown: '待核实' }
const latest = (t: Topic) => Math.max(...t.evidence.map((e) => Date.parse(e.publishedAt || e.fetchedAt)))
const hasLink = (s: string) => /^https?:\/\//i.test(s) && URL.canParse(s)
const perPage = 30

function bestRole(topic: Topic) {
  const top = scoreFor(topic)
  return Object.keys(topic.scores).find((id) => topic.scores[id] === top)
}

export function Intel({ ui }: { ui: UI }) {
  const { data } = ui
  const [roleId, setRoleId] = useState('')
  const [source, setSource] = useState('')
  const [verification, setVerification] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState('score')
  const [term, setTerm] = useState('')
  const [ids, setIds] = useState<string[]>([])
  const [limit, setLimit] = useState(perPage)
  const base = useMemo(() => {
    const needle = term.trim().toLowerCase()
    const rows = rankTopics(
      data.topics.filter((t) => {
        if (verification && t.verification !== verification) return false
        if (source && !t.evidence.some((i) => (i.sourceId || '_manual') === source)) return false
        return (
          !needle ||
          [t.title, t.summary, ...t.evidence.flatMap((e) => [e.title, e.url, e.text])].some((v) =>
            v.toLowerCase().includes(needle),
          )
        )
      }),
      roleId,
    )
    if (sort === 'date') rows.sort((a, b) => latest(b) - latest(a))
    if (sort === 'new') rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return rows
  }, [data.topics, roleId, source, sort, term, verification])
  const counts: Record<string, number> = {}
  for (const t of base) {
    const k = scoreFor(t, roleId).status
    counts[k] = (counts[k] || 0) + 1
  }
  const tabs: Record<string, string> = { '': '全部 ' + base.length }
  for (const [key, label] of Object.entries(labels)) tabs[key] = label + ' ' + (counts[key] || 0)
  const rows = base.filter((t) => !status || scoreFor(t, roleId).status === status)
  const selected = rows.filter((t) => ids.includes(t.id))
  const shared = data.roles.filter(
    (r) =>
      (!roleId || r.id === roleId) &&
      selected.every((t) => t.scores[r.id] && t.scores[r.id].status !== 'excluded' && !t.conflicts.length),
  )
  const preferred = selected.length ? bestRole(selected[0]) : undefined
  const defaultRole = shared.find((r) => r.id === preferred) || shared[0]
  function filter(setter: (s: string) => void) {
    return (next: string) => {
      setter(next)
      setLimit(perPage)
      setIds([])
    }
  }
  function select(id: string) {
    if (!ids.includes(id) && ids.length >= 12) return ui.notice('一份稿件最多可以选择 12 个选题')
    setIds(toggle(ids, id))
  }
  function clear() {
    setStatus('')
    setSource('')
    setVerification('')
    setRoleId('')
    setTerm('')
    setIds([])
    setLimit(perPage)
  }

  return (
    <div className="stack intel">
      <div className="row intel-tools">
        <Filter value={term} onChange={filter(setTerm)} placeholder="搜索标题、原文或网址" />
        <RolePick data={data} id={roleId} onChange={filter(setRoleId)} />
        <select aria-label="筛选信源" value={source} onChange={(e) => filter(setSource)(e.target.value)}>
          <option value="">全部信源</option>
          {data.sources.map((s) => (
            <option value={s.id} key={s.id}>
              {s.name}
            </option>
          ))}
          <option value="_manual">手动添加</option>
        </select>
        <select
          aria-label="筛选核实状态"
          value={verification}
          onChange={(e) => filter(setVerification)(e.target.value)}
        >
          <option value="">核实状态</option>
          {Object.entries(verify).map(([k, v]) => (
            <option value={k} key={k}>
              {v}
            </option>
          ))}
        </select>
        <select aria-label="排列方式" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="score">评分最高</option>
          <option value="date">原文最新</option>
          <option value="new">最近收录</option>
        </select>
      </div>
      <div className="panel intel-feed">
        <div className="intel-tabs">
          <Tabs items={tabs} value={status} change={filter(setStatus)} />
        </div>
        {selected.length > 0 && (
          <div className="row intel-selection">
            <button className="icon" aria-label="清空选择" onClick={() => setIds([])}>
              <X size={15} />
            </button>
            <div className="grow">
              已选 {selected.length} 项
              {!defaultRole && <div className="hint">请移除证据冲突、已排除或没有共同角色的选题</div>}
            </div>
            <button
              disabled={!defaultRole || ui.busy}
              className="btn primary small"
              onClick={() =>
                ui.open({ kind: 'create', topicIds: selected.map((t) => t.id), roleId: defaultRole?.id })
              }
            >
              <PenLine size={15} />
              {selected.length > 1 ? '合并创作' : '开始创作'}
            </button>
          </div>
        )}
        {rows.slice(0, limit).map((t) => (
          <div className={'intel-row' + (ids.includes(t.id) ? ' is-checked' : '')} key={t.id}>
            {ui.canEdit && (
              <label className="intel-check">
                <input
                  type="checkbox"
                  checked={ids.includes(t.id)}
                  aria-label={'选择 ' + t.title}
                  onChange={() => select(t.id)}
                />
              </label>
            )}
            <TopicLine ui={ui} t={t} roleId={roleId} full />
          </div>
        ))}
        {!rows.length ? (
          <Empty
            action={
              data.topics.length > 0 ? (
                <button className="btn small" onClick={clear}>
                  清空筛选
                </button>
              ) : undefined
            }
          >
            {data.topics.length ? '没有符合当前筛选条件的选题' : '添加素材或检查信源后，选题会出现在这里。'}
          </Empty>
        ) : rows.length > limit ? (
          <div className="intel-more">
            <button className="btn small" onClick={() => setLimit(limit + perPage)}>
              加载更多 · 还剩 {rows.length - limit} 条
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function SourceEvidence({ ui, raw, index }: { ui: UI; raw: Raw; index: number }) {
  const link = hasLink(raw.url)
  const label =
    ui.data.sources.find((s) => s.id === raw.sourceId)?.name ||
    (link ? new URL(raw.url).hostname : '手动资料')
  const old =
    raw.previous && typeof raw.previous === 'object' && 'text' in raw.previous ? raw.previous.text : null
  return (
    <li className="intel-evidence" id={'evidence-' + index}>
      <span className="intel-ref">{index + 1}</span>
      <div className="row intel-source-meta">
        <strong>{label}</strong>
        <span className="tag">{trustNames[raw.trust]}</span>
        <span className="hint">
          {raw.publishedAt ? time(raw.publishedAt) + ' 发布' : '原文未标明发布时间'}
        </span>
      </div>
      {link ? (
        <a className="intel-link" href={raw.url} target="_blank" rel="noopener noreferrer">
          {raw.title} <ArrowUpRight size={14} />
        </a>
      ) : (
        <strong>{raw.title}</strong>
      )}
      <div className="hint">
        {raw.author && raw.author + ' · '}
        {time(raw.fetchedAt)} 采集 · 权重 {raw.weight}
      </div>
      {typeof raw.searchQuery === 'string' && <div className="hint">检索词 · {raw.searchQuery}</div>}
      {raw.origin && raw.origin !== raw.url && hasLink(raw.origin) && (
        <a className="intel-link" href={raw.origin} target="_blank" rel="noopener noreferrer">
          页面引用的来源 <ArrowUpRight size={13} />
        </a>
      )}
      {raw.text && (
        <details>
          <summary>查看采集原文</summary>
          <p className="intel-excerpt">{raw.text}</p>
        </details>
      )}
      {typeof old === 'string' && (
        <details>
          <summary>对照上个版本</summary>
          <p className="intel-excerpt">{old}</p>
        </details>
      )}
    </li>
  )
}

function Resolve({ ui, topic }: { ui: UI; topic: Topic }) {
  const options = topic.evidence.filter((e) => e.trust === 'official' && hasLink(e.url))
  const [url, setUrl] = useState(options[0]?.url || '')
  const [reason, setReason] = useState('')
  if (!ui.admin || !options.length || topic.conflicts.some((x) => x.includes('指令'))) return null
  return (
    <details className="intel-resolve">
      <summary>按官方原文解决冲突</summary>
      <div className="stack">
        <div className="hint">
          核对原文后，系统将保存旧版本，仅保留下方选中的证据，并将关联的未发稿件退回审核。
        </div>
        <Field label="采用的证据">
          <select value={url} onChange={(e) => setUrl(e.target.value)}>
            {options.map((e) => (
              <option value={e.url} key={e.url}>
                {new URL(e.url).hostname} · {e.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="核实说明">
          <textarea
            rows={2}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="说明核对结果和选择该来源的原因"
          />
        </Field>
        <button
          className="btn"
          disabled={ui.busy || !url || reason.trim().length < 4}
          onClick={() =>
            ui
              .run('resolve', { id: topic.id, url, reason }, '已保存核实结果，关联稿件需重新审核')
              .catch(() => {})
          }
        >
          确认采用并重新评分
        </button>
      </div>
    </details>
  )
}

export function TopicDetail({ ui, id, roleId }: { ui: UI; id: string; roleId?: string }) {
  const t = ui.data.topics.find((t) => t.id === id)
  const [picked, setPicked] = useState(roleId || '')
  if (!t) return <Empty>找不到该选题</Empty>
  const roles = ui.data.roles.filter((r) => t.scores[r.id])
  const chosen = roles.find((r) => r.id === picked) || roles.find((r) => r.id === bestRole(t)) || roles[0]
  const score = chosen && t.scores[chosen.id]
  const conflicts = t.conflicts.length > 0
  const drafts = ui.data.drafts.filter((d) => d.topicIds.includes(id))
  const evidence = t.evidence
    .slice()
    .sort((a, b) => Date.parse(a.publishedAt || a.fetchedAt) - Date.parse(b.publishedAt || b.fetchedAt))
  const StateIcon = conflicts ? CircleAlert : t.verification === 'verified' ? ShieldCheck : CalendarClock
  const block = conflicts || !score || score.status === 'excluded'
  return (
    <div className="stack intel-detail">
      <div className="intel-head">
        <div className="row">
          <span className={'intel-verification ' + t.verification}>
            <StateIcon size={15} />
            {verify[t.verification]}
          </span>
          <span className="hint">
            {evidence.length} 份证据 · {time(t.createdAt)} 收录
          </span>
        </div>
        <h2>{t.title}</h2>
        {t.summary && <p>{t.summary}</p>}
      </div>
      {conflicts && (
        <div className="intel-conflict">
          <strong>已暂停创作与发布</strong>
          {t.conflicts.map((c, i) => (
            <div key={i}>{c}</div>
          ))}
          <Resolve ui={ui} topic={t} />
        </div>
      )}
      {score && chosen && (
        <section className="intel-section stack">
          <div className="between">
            <h3>角色评分</h3>
            {ui.canEdit && (
              <button
                disabled={ui.busy || block}
                className="btn small primary"
                onClick={() => ui.open({ kind: 'create', topicIds: [id], roleId: chosen.id })}
              >
                <PenLine size={15} />
                开始创作
              </button>
            )}
          </div>
          <div className="row intel-roles">
            {roles.map((r) => (
              <button
                key={r.id}
                onClick={() => setPicked(r.id)}
                aria-pressed={chosen.id === r.id}
                className="intel-role"
              >
                <Avatar role={r} size={21} />
                <span>{r.name}</span>
                <strong>{t.scores[r.id].value}</strong>
              </button>
            ))}
          </div>
          <div className="intel-breakdown">
            <div className="row">
              <span className={'score ' + score.status}>{score.value}</span>
              <strong>{labels[score.status]}</strong>
              <span className="hint">{score.matches.length ? '命中 ' + score.matches.join('、') : ''}</span>
            </div>
            {score.reasons.slice(6).map((text, i) => (
              <p className="intel-stop" key={i}>
                {text}
              </p>
            ))}
            {dims.map((dim, i) => (
              <div key={dim} className="intel-dim">
                <span>{dim}</span>
                <div className="intel-scale">
                  <i
                    style={{
                      width: (chosen.weights[i] ? (100 * score.parts[i]) / chosen.weights[i] : 0) + '%',
                    }}
                  />
                </div>
                <span>
                  {score.parts[i]} / {chosen.weights[i]}
                </span>
                <span className="hint">{score.reasons[i]}</span>
              </div>
            ))}
          </div>
          {!!score.similar.length && (
            <details>
              <summary>相似历史选题 · {score.similar.length}</summary>
              {score.similar.map((title, i) => {
                const other = ui.data.topics.find(
                  (x) => x.title === title && x.id !== id && x.scores[chosen.id],
                )
                return other ? (
                  <button
                    className="intel-history"
                    key={i}
                    onClick={() => ui.open({ kind: 'topic', id: other.id, roleId: chosen.id })}
                  >
                    {title} <ArrowUpRight size={14} />
                  </button>
                ) : (
                  <p key={i}>{title}</p>
                )
              })}
            </details>
          )}
        </section>
      )}
      <section className="intel-section stack">
        <h3>关键事实</h3>
        {t.facts.length ? (
          <ol className="intel-facts">
            {t.facts.map((f, i) => (
              <li key={i}>
                {f.text}
                {f.urls.map((url) => {
                  const n = evidence.findIndex((e) => e.url === url)
                  return n < 0 ? null : (
                    <button
                      key={url}
                      className="intel-note"
                      title={evidence[n].title}
                      aria-label={'查看证据 ' + (n + 1)}
                      onClick={() =>
                        document.getElementById('evidence-' + n)?.scrollIntoView({ block: 'center' })
                      }
                    >
                      {n + 1}
                    </button>
                  )
                })}
              </li>
            ))}
          </ol>
        ) : (
          <span className="hint">未提取到可直接引用的事实，请核对原始素材。</span>
        )}
      </section>
      <section className="intel-section stack">
        <div className="between">
          <h3>来源时间线</h3>
          {ui.admin && (
            <button
              className="link"
              onClick={() =>
                ui.open({
                  kind: 'source',
                  source: {
                    ...newSource(),
                    type: 'search',
                    name: '持续追踪 · ' + t.title.slice(0, 72),
                    query: t.title,
                    roleIds: roles.map((r) => r.id),
                  },
                })
              }
            >
              持续追踪
            </button>
          )}
        </div>
        {ui.admin &&
          !conflicts &&
          evidence
            .filter((e) => e.trust === 'unknown' && hasLink(e.url))
            .map((e) => (
              <div key={e.url} className="stack">
                <a href={e.url} className="accent" rel="noopener noreferrer" target="_blank">
                  核对原文 · {e.title} ↗
                </a>
                <div className="row">
                  {(['official', 'media'] as const).map((k) => (
                    <button
                      key={k}
                      disabled={ui.busy}
                      className="btn small"
                      onClick={() => {
                        if (confirm('确认已核对这条原文，并将其标记为' + trustNames[k] + '？'))
                          ui.run(
                            'confirmEvidence',
                            { id, url: e.url, trust: k, updatedAt: t.updatedAt },
                            '已更新可信度与评分',
                          ).catch(() => {})
                      }}
                    >
                      确认{trustNames[k]}
                    </button>
                  ))}
                </div>
              </div>
            ))}

        <ol className="intel-timeline">
          {evidence.map((e, i) => (
            <SourceEvidence ui={ui} raw={e} index={i} key={i} />
          ))}
        </ol>
      </section>
      {!!drafts.length && (
        <section className="intel-section stack">
          <h3>关联稿件</h3>
          {drafts.map((d) => (
            <button
              key={d.id}
              className="intel-history row"
              onClick={() => ui.open({ kind: 'draft', id: d.id })}
            >
              <FileText size={15} />
              <span className="grow">{d.title}</span>
              <span className="hint">
                {formats[d.format]} · {statuses[d.status]}
              </span>
            </button>
          ))}
        </section>
      )}
    </div>
  )
}

type IngestResult = { topic: string; drafts?: string[]; failures?: string[] }
function recipientsLabel(roles: Role[], id: string) {
  return roles.find((r) => r.id === id)?.name || '运营角色'
}

export function Manual({ ui }: { ui: UI }) {
  const roles = ui.data.roles
  const [input, setInput] = useState('')
  const [title, setTitle] = useState('')
  const [ids, setIds] = useState<string[]>(roles.length ? [roles[0].id] : [])
  const [trust, setTrust] = useState<Trust>(ui.admin ? 'unknown' : 'media')
  const [create, setCreate] = useState(false)
  const [format, setFormat] = useState<Format>('short')
  const [fileBusy, setFileBusy] = useState(false)
  const [result, setResult] = useState<IngestResult>()
  const ref = useRef<HTMLInputElement>(null)
  const isLink = /^https?:\/\/\S+$/i.test(input.trim())
  async function importFile(file?: File) {
    if (!file) return
    if (!/\.(txt|md|markdown|csv|tsv|json|log|rst)$/i.test(file.name) || file.size > 400000)
      return ui.notice('请选择小于 400 KB 的纯文本、Markdown、CSV 或 JSON 文件')
    setFileBusy(true)
    try {
      const text = (await file.text()).trim()
      if (!text || text.length > 100000 || /\x00|\ufffd/.test(text))
        return ui.notice('仅支持 10 万字符以内的 UTF-8 文本文件')
      setInput(text)
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 200))
      ui.dirty(true)
    } catch {
      ui.notice('无法读取文件，请检查编码或粘贴文字')
    } finally {
      setFileBusy(false)
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!input.trim() || !ids.length || ui.busy || fileBusy) return
    ui.run<IngestResult>('manual', {
      input: input.trim(),
      title: title.trim(),
      roleIds: ids,
      trust,
      create,
      format,
    })
      .then((saved) => {
        ui.dirty(false)
        if (saved.failures?.length || (saved.drafts?.length || 0) > 1) {
          setResult(saved)
          return
        }
        if (saved.drafts?.[0]) return ui.open({ kind: 'draft', id: saved.drafts[0] })
        ui.open({ kind: 'topic', id: saved.topic, roleId: ids[0] })
      })
      .catch(() => {})
  }
  if (result)
    return (
      <div className="stack intel-manual">
        <h3 className="row">
          <CircleCheck size={18} />
          已收录素材
        </h3>
        {(result.drafts || []).map((id) => {
          const d = ui.data.drafts.find((d) => d.id === id)
          return d ? (
            <button className="intel-history row" key={id} onClick={() => ui.open({ kind: 'draft', id })}>
              <span className="grow">
                {recipientsLabel(roles, d.roleId)} · {d.title}
              </span>
              <ArrowUpRight size={15} />
            </button>
          ) : null
        })}
        {result.failures?.length ? (
          <div className="intel-conflict">
            <strong>有 {result.failures.length} 个角色未完成创作</strong>
            {[...new Set(result.failures)].map((reason) => (
              <div key={reason}>{reason}</div>
            ))}
          </div>
        ) : null}
        <button className="btn" onClick={() => ui.open({ kind: 'topic', id: result.topic, roleId: ids[0] })}>
          查看选题与评分
        </button>
      </div>
    )
  if (!roles.length) return <Empty>请先创建一个运营角色。</Empty>
  return (
    <form className="stack intel-manual" onSubmit={submit}>
      <div>
        <div className="between intel-input-label">
          <label htmlFor="intel-input">文章链接或素材正文</label>
          <input
            ref={ref}
            type="file"
            hidden
            accept=".txt,.md,.markdown,.csv,.tsv,.json,.log,.rst"
            onChange={(e) => {
              const item = e.target.files?.[0]
              e.target.value = ''
              void importFile(item)
            }}
          />
          <button
            type="button"
            className="btn small"
            disabled={ui.busy || fileBusy || !!input.trim()}
            onClick={() => ref.current?.click()}
          >
            <FileUp size={15} />
            导入文件
          </button>
        </div>
        <textarea
          id="intel-input"
          autoFocus
          rows={6}
          required
          maxLength={100000}
          value={input}
          disabled={fileBusy || ui.busy}
          onChange={(e) => {
            setInput(e.target.value)
            ui.dirty(!!(e.target.value || title))
          }}
          placeholder="粘贴一条公开网页链接，或输入你自己的素材…"
        />
        <div className="hint">
          {isLink
            ? '系统会提取正文和原始发布时间。'
            : '支持 TXT、Markdown、CSV、JSON，每次一份，最多 10 万字符。'}
        </div>
      </div>
      <Field label="标题（可选）">
        <input
          maxLength={200}
          placeholder="留空自动提取"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value)
            ui.dirty(!!(e.target.value || input))
          }}
        />
      </Field>
      {ui.admin && (
        <Field label="来源可信度" hint="仅将可追溯的原始公告、论文或官方更新标为一手来源。">
          <select value={trust} onChange={(e) => setTrust(e.target.value as Trust)}>
            <option value="unknown">待核实</option>
            <option value="media">可信二手报道</option>
            <option value="official">官方或一手资料</option>
          </select>
        </Field>
      )}
      <div>
        <div className="between intel-input-label">
          <span>分配角色 · {ids.length}</span>
          <button
            type="button"
            className="intel-link"
            onClick={() => setIds(ids.length === roles.length ? [] : roles.map((r) => r.id))}
          >
            {ids.length === roles.length ? '取消全选' : '全选'}
          </button>
        </div>
        <div className="row intel-roles">
          {roles.map((r) => (
            <button
              className="intel-role"
              type="button"
              key={r.id}
              aria-pressed={ids.includes(r.id)}
              onClick={() => setIds(toggle(ids, r.id))}
            >
              <Avatar role={r} size={21} />
              {r.name}
            </button>
          ))}
        </div>
      </div>
      <div className="stack intel-breakdown">
        <label className="row">
          <input type="checkbox" checked={create} onChange={(e) => setCreate(e.target.checked)} />
          收录后立即为所选角色分别创作
        </label>
        {create ? (
          <Field label="输出格式" hint="每个角色独立成稿，使用各自的语言、文风和品牌设置。">
            <select value={format} onChange={(e) => setFormat(e.target.value as Format)}>
              {Object.entries(formats).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        ) : trust === 'media' ? (
          <div className="hint">符合选题规则的二手报道会进入快讯审核。</div>
        ) : null}
      </div>
      <button className="btn primary" disabled={!input.trim() || !ids.length || ui.busy || fileBusy}>
        {ui.busy ? <Loading /> : create ? <PenLine size={16} /> : <Layers size={16} />}
        {create ? '收录并创作' : '收录并评分'}
      </button>
    </form>
  )
}
