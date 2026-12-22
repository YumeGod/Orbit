'use client'

import { useRef, useState } from 'react'
import {
  Archive,
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Copy,
  Download,
  Eye,
  FileText,
  History,
  ImagePlus,
  Pause,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Undo2,
  Upload,
} from 'lucide-react'
import type { UI } from './ui'
import type { Content, Draft, Role, Slide, Topic } from '../lib/types'
import { formats, isX, locked, statuses, verify } from '../lib/shared'
import './editor.css'

type Version = { id: string; at: string; data: Draft }
type Mode = 'preview' | 'edit' | 'history'
const timestamp = (iso: string) =>
  new Date(iso).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
const fields = ({ title, body, tags, slides, angle }: Draft): Content => ({
  title,
  body,
  tags,
  slides,
  angle,
  checks: [],
})
const asset = (id: string) => '/api/asset?id=' + encodeURIComponent(id)
const file = (d: Draft, kind: string, i = 0) =>
  '/api/export?' + new URLSearchParams({ id: d.id, kind, index: String(i), v: String(d.revision) }).toString()
const pageNo = (i: number) => String(i + 1).padStart(2, '0')

function Evidence({ draft, topics, ui }: { draft: Draft; topics: Topic[]; ui: UI }) {
  const flags = [...new Set(topics.map((t) => verify[t.verification]))]
  const count = topics.reduce((n, t) => n + t.evidence.length, 0)
  return (
    <details className="ed-evidence">
      <summary>
        <ShieldCheck size={17} />
        事实与来源{' '}
        <span>
          {count} 份 · {flags.join('、')}
        </span>
        <ChevronDown size={15} />
      </summary>
      {draft.citations?.length ? (
        <section className="ed-facts">
          <strong>成稿引用</strong>
          {draft.citations.map((claim, i) => (
            <div key={i}>
              {claim.text}{' '}
              {claim.urls
                .filter((url) => /^https?:\/\//i.test(url))
                .map((url, j) => (
                  <a key={j} href={url} target="_blank" rel="noopener noreferrer">
                    [{j + 1}]
                  </a>
                ))}
            </div>
          ))}
        </section>
      ) : null}
      {topics.map((t) => (
        <section className="ed-facts" key={t.id}>
          <button
            className="ed-link"
            onClick={() => ui.open({ kind: 'topic', id: t.id, roleId: draft.roleId })}
          >
            {t.title}
            <ArrowUpRight size={14} />
          </button>
          {t.evidence.map((e, i) => (
            <div key={i}>
              {/^https?:\/\//i.test(e.url) ? (
                <a href={e.url} target="_blank" rel="noopener noreferrer">
                  [{i + 1}] {e.title} ↗
                </a>
              ) : (
                <span>
                  [{i + 1}] 自有资料 · {e.title}
                </span>
              )}
              {e.publishedAt && <small> · {timestamp(e.publishedAt)}</small>}
            </div>
          ))}
          {t.facts.map((f, i) => (
            <p key={i}>
              {f.text}{' '}
              {t.evidence.map((e, j) => (f.urls.includes(e.url) ? <small key={j}>[{j + 1}] </small> : null))}
            </p>
          ))}
        </section>
      ))}
    </details>
  )
}

function Pages({ length, index, pick }: { length: number; index: number; pick: (i: number) => void }) {
  if (length < 2) return null
  return (
    <div className="ed-pages" aria-label="图片页码">
      {Array.from({ length }, (_, i) => (
        <button type="button" key={i} aria-current={i === index ? 'page' : undefined} onClick={() => pick(i)}>
          {pageNo(i)}
        </button>
      ))}
    </div>
  )
}

function Preview({
  d,
  role,
  ui,
  index,
  pick,
}: {
  d: Draft
  role: Role
  ui: UI
  index: number
  pick: (i: number) => void
}) {
  const [failure, setFailure] = useState('')
  const slide = d.slides[index],
    pic = file(d, 'jpg', index)
  const x = isX(d.format)
  const posts = d.format === 'thread' ? d.body.split(/\r?\n[ \t]*---[ \t]*\r?\n/) : [d.body]
  const ig = d.format === 'carousel' || d.format === 'instagram'
  const gallery = slide && (
    <div className="ed-gallery">
      <div className="ed-frame">
        {failure === pic ? (
          <button className="ed-link" onClick={() => setFailure('')}>
            <RefreshCw size={14} />
            排版失败，重试
          </button>
        ) : (
          <img key={pic} className="ed-jpg" src={pic} alt={slide.alt} onError={() => setFailure(pic)} />
        )}
        {index > 0 && (
          <button aria-label="上一页" onClick={() => pick(index - 1)} className="ed-prev">
            <ChevronLeft size={20} />
          </button>
        )}
        {index + 1 < d.slides.length && (
          <button aria-label="下一页" onClick={() => pick(index + 1)} className="ed-next">
            <ChevronRight size={20} />
          </button>
        )}
      </div>
      <div className="ed-between">
        <Pages length={d.slides.length} index={index} pick={pick} />
        <a className="ed-link" href={pic + '&download=1'} download>
          <Download size={14} />
          下载本页
        </a>
      </div>
    </div>
  )
  const copy = async () => {
    try {
      await navigator.clipboard.writeText([d.body, ...(ig ? [d.tags.join(' ')] : [])].join('\n\n').trim())
      ui.notice('已复制正文')
    } catch {
      ui.notice('浏览器未允许复制，请直接选中文本复制')
    }
  }
  return (
    <>
      <div className="ed-preview">
        {ig && gallery}
        {d.format === 'markdown' && <h3>{d.title}</h3>}
        {posts.map((post, i) => (
          <article key={i} className={x ? 'ed-post' : ''}>
            {x && (
              <div className="ed-profile">
                {role.logo ? (
                  <img alt="" src={asset(role.logo)} />
                ) : (
                  <span style={{ background: role.color }}>{Array.from(role.name)[0]}</span>
                )}
                <strong>{role.name}</strong>
                {ui.data.connections[role.id] && <small>@{ui.data.connections[role.id]}</small>}
                {posts.length > 1 && (
                  <small>
                    {i + 1} / {posts.length}
                  </small>
                )}
              </div>
            )}
            <div className="ed-copy">
              {d.format === 'markdown'
                ? post
                    .split(/^(#{1,3} .+)$/gm)
                    .map((s, j) =>
                      /^#{1,3} /.test(s) ? <strong key={j}>{s.replace(/^#+ /, '')}</strong> : s,
                    )
                : post}
            </div>
          </article>
        ))}
        {x && gallery}
        {ig && <p className="ed-tags">{d.tags.join(' ')}</p>}
        <button className="ed-link" onClick={copy}>
          <Copy size={14} />
          复制正文
        </button>
      </div>
      {d.angle && <div className="ed-note">创作角度 · {d.angle}</div>}
    </>
  )
}

type SlideEditorProps = {
  ui: UI
  d: Draft
  role: Role
  index: number
  current: Content
  change: (patch: Partial<Content>) => void
  pick: (i: number) => void
}
function SlideEditor({ ui, d, role, index, current, change, pick }: SlideEditorProps) {
  const input = useRef<HTMLInputElement>(null)
  const [working, setWorking] = useState(false)
  const slide = current.slides[index]
  if (!slide) return null
  const images = ui.data.assets.filter((a) => /^image\/(png|jpeg|webp)$/.test(a.mime))
  const update = (value: Partial<Slide>) =>
    change({
      slides: current.slides.map((s, i) => {
        if (i !== index) return s
        const next = { ...s, ...value }
        if (!('alt' in value) && s.alt === [s.title, s.text].filter(Boolean).join(' · '))
          next.alt = [next.title, next.text].filter(Boolean).join(' · ')
        return next
      }),
    })
  const replace = async (file?: File) => {
    setWorking(true)
    try {
      const image = file
        ? await ui.upload(file, role.id)
        : await ui.run<string>('draw', { id: d.id, revision: d.revision, index, slide }, '配图已存入素材库')
      if (image) update({ image })
    } catch {
      /* ui reports the failure */
    } finally {
      setWorking(false)
    }
  }
  return (
    <section className="ed-images">
      <div className="ed-between">
        <strong>图文排版</strong>
        <Pages length={current.slides.length} index={index} pick={pick} />
      </div>
      <div className="ed-image-row">
        {slide.image ? (
          <img src={asset(slide.image)} alt={slide.alt} />
        ) : (
          <div className="ed-no-image">
            <ImagePlus size={19} />
            品牌图形
          </div>
        )}
        <div>
          <select
            aria-label="从素材库选择图片"
            value={slide.image || ''}
            onChange={(e) => update({ image: e.target.value || undefined })}
          >
            <option value="">使用品牌图形</option>
            {images.map((a) => (
              <option value={a.id} key={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <div className="ed-controls">
            {ui.canEdit && (
              <button className="btn small" onClick={() => input.current?.click()} disabled={working}>
                <Upload size={14} />
                替换
              </button>
            )}
            <input
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp"
              ref={input}
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void replace(f)
              }}
            />
            <button
              className="btn small"
              onClick={() => void replace()}
              disabled={working || !ui.data.configured.includes('openai')}
            >
              <Sparkles size={14} />
              {working ? '处理中…' : 'AI 重绘'}
            </button>
          </div>
        </div>
      </div>
      <div className="ed-note">
        {ui.data.configured.includes('openai') ? '重绘会消耗一次生图额度。' : '接入 OpenAI 后可重绘。'}
        保存后会重新排版整组图片。
      </div>
      <label>
        图片标题
        <input value={slide.title} maxLength={130} onChange={(e) => update({ title: e.target.value })} />
      </label>
      <label>
        图片正文
        <textarea
          rows={3}
          value={slide.text}
          maxLength={400}
          onChange={(e) => update({ text: e.target.value })}
        />
      </label>
      <label>
        替代文本
        <input value={slide.alt} onChange={(e) => update({ alt: e.target.value })} />
      </label>
    </section>
  )
}

function Compose(props: SlideEditorProps) {
  const { d, current, change } = props
  // Keep separators intact while typing; normalize only when saving.
  const [tagString, setTagString] = useState(current.tags.join(' '))
  return (
    <fieldset className="ed-form" disabled={props.ui.busy}>
      <label>
        标题
        <input
          value={current.title}
          maxLength={500}
          onChange={(e) => {
            const title = e.target.value
            change({
              title,
              slides: current.slides.map((s, i) =>
                i || s.title !== current.title
                  ? s
                  : {
                      ...s,
                      title,
                      alt: s.alt.startsWith(s.title) ? title + s.alt.slice(s.title.length) : s.alt,
                    },
              ),
            })
          }}
        />
      </label>
      <label>
        创作角度
        <input value={current.angle} onChange={(e) => change({ angle: e.target.value })} />
      </label>
      <label>
        <span className="ed-between">
          正文 <small>{Array.from(current.body).length} 字</small>
        </span>
        <textarea
          rows={d.format === 'short' || d.format === 'image' ? 6 : 11}
          value={current.body}
          onChange={(e) => change({ body: e.target.value })}
        />
        {d.format === 'thread' && <small>两条帖子之间用单独一行 --- 分隔</small>}
      </label>
      {!isX(d.format) && (
        <label>
          标签
          <input
            value={tagString}
            placeholder="#设计 #开发工具"
            onChange={(e) => {
              setTagString(e.target.value)
              change({
                tags: e.target.value
                  .split(/[，,、\s]+/u)
                  .filter(Boolean)
                  .map((t) => (t.startsWith('#') ? t : '#' + t)),
              })
            }}
          />
        </label>
      )}
      <SlideEditor {...props} />
    </fieldset>
  )
}

function Actions({ ui, d, role }: { ui: UI; d: Draft; role: Role }) {
  const [mode, setMode] = useState<'reject' | 'schedule' | ''>('')
  const [reason, setReason] = useState('')
  const [at, setAt] = useState('')
  const act = async (action: string, success: string) => {
    try {
      await ui.run(
        action,
        {
          id: d.id,
          items: [{ id: d.id, revision: d.revision }],
          reason: reason.trim(),
          at: action === 'schedule' && at ? new Date(at).toISOString() : undefined,
        },
        success,
      )
      setMode('')
      setReason('')
    } catch {
      /* ui reports the failure */
    }
  }
  const canReview = ui.canReview && !locked(d)
  const hasApproval = d.approvedRevision === d.revision
  const allowX = isX(d.format) && role.mode !== 'create' && role.channels.includes(d.format)
  const scheduled = d.status === 'scheduled'
  const canSchedule =
    canReview && allowX && hasApproval && ['scheduled', 'approved', 'paused'].includes(d.status)
  const decidable = canReview && ['draft', 'review', 'failed', 'paused', 'rejected'].includes(d.status)
  return (
    <fieldset disabled={ui.busy} className="ed-actions">
      {mode === 'reject' ? (
        <>
          <textarea
            aria-label="退回原因"
            autoFocus
            rows={2}
            maxLength={500}
            value={reason}
            placeholder="说说需要修改的地方，反馈会记入角色记忆"
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="ed-controls">
            <button className="btn" onClick={() => setMode('')}>
              取消
            </button>
            <button
              disabled={!reason.trim()}
              className="btn danger"
              onClick={() => act('reject', '已退回修改')}
            >
              确认退回
            </button>
          </div>
        </>
      ) : mode === 'schedule' ? (
        <>
          <label>
            发布时间 · 本机时区 {Intl.DateTimeFormat().resolvedOptions().timeZone}
            <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
          </label>
          <div className="ed-note">留空时使用角色的下个可用时段。届时将向 X 发布。</div>
          <div className="ed-controls">
            <button className="btn" onClick={() => setMode('')}>
              取消
            </button>
            <button className="btn primary" onClick={() => act('schedule', '已加入发布日历')}>
              确认排期
            </button>
          </div>
        </>
      ) : (
        <>
          {scheduled && d.scheduledAt && (
            <div className="ed-note">计划于 {timestamp(d.scheduledAt)} 发布到 X</div>
          )}
          {canSchedule && !ui.data.connections[role.id] && (
            <div className="ed-note">尚未绑定 X，可直接导出。绑定后可排期。</div>
          )}
          {d.status === 'uncertain' && (
            <div className="ed-note">等待核对 X 的实际结果。核对期间将禁止重复发送。</div>
          )}
          <div className="ed-controls">
            {decidable && d.status !== 'rejected' && (
              <button className="btn" onClick={() => setMode('reject')}>
                <Undo2 size={15} />
                退回修改
              </button>
            )}
            {decidable && !hasApproval && (
              <button
                className="btn primary"
                disabled={!!d.checks.length}
                onClick={() => act('approve', '审核通过，尚未发布')}
              >
                <Check size={16} />
                审核通过
              </button>
            )}
            {ui.canEdit && !decidable && ['draft', 'rejected'].includes(d.status) && (
              <button className="btn primary" onClick={() => act('submit', '已提交审核')}>
                提交审核
              </button>
            )}
            {canReview && scheduled && (
              <button className="btn" onClick={() => act('pauseDraft', '已暂停排期')}>
                <Pause size={15} />
                暂停排期
              </button>
            )}
            {canSchedule && ui.data.connections[role.id] && (
              <button className="btn primary" onClick={() => setMode('schedule')}>
                <CalendarDays size={15} />
                {scheduled ? '调整排期' : '排期发布'}
              </button>
            )}
            {ui.admin && ['published', 'uncertain'].includes(d.status) && (
              <button className="btn" onClick={() => act('sync', '已检查 X 的最新状态')}>
                <RefreshCw size={14} />
                {d.status === 'published' ? '同步表现' : '核对发布状态'}
              </button>
            )}
          </div>
        </>
      )}
    </fieldset>
  )
}

function Workspace({ ui, d, role }: { ui: UI; d: Draft; role: Role }) {
  const [mode, setMode] = useState<Mode>('preview')
  const [index, pick] = useState(0)
  const [versions, setVersions] = useState<Version[]>([])
  const [edit, setEdit] = useState<{ content: Content; revision: number }>()
  const writable = ui.canEdit && !locked(d)
  const stale = !!edit && edit.revision !== d.revision
  const change = (patch: Partial<Content>) => {
    setEdit((previous) => ({
      revision: previous?.revision ?? d.revision,
      content: { ...(previous?.content || fields(d)), ...patch },
    }))
    ui.dirty(true)
  }
  const reset = () => {
    setEdit(undefined)
    ui.dirty(false)
    setMode('preview')
  }
  const save = async () => {
    if (stale) return
    try {
      await ui.run(
        'edit',
        { id: d.id, revision: d.revision, content: edit?.content || fields(d) },
        '新版本已保存并提交审核',
      )
      reset()
    } catch {
      /* ui reports the failure */
    }
  }
  const history = async () => {
    try {
      const items = await ui.run<Version[]>('versions', { id: d.id })
      setVersions(items)
      setMode('history')
    } catch {
      /* ui reports the failure */
    }
  }
  const topics = ui.data.topics.filter((t) => d.topicIds.includes(t.id))
  return (
    <div className="ed">
      <div className="ed-info">
        <span className="ed-dot" style={{ background: role.color }} />
        {role.name}
        <small>·</small>
        {formats[d.format]}
        <small>
          v{d.revision} · {d.generator || '本地模板'}
        </small>
        <span className="ed-state">{statuses[d.status]}</span>
      </div>
      <div className="ed-nav">
        <button data-active={mode === 'preview'} disabled={!!edit} onClick={() => setMode('preview')}>
          <Eye size={15} />
          预览
        </button>
        {writable && (
          <button data-active={mode === 'edit'} onClick={() => setMode('edit')}>
            <Pencil size={14} />
            编辑
          </button>
        )}
        <button data-active={mode === 'history'} disabled={!!edit || ui.busy} onClick={history}>
          <History size={15} />
          版本
        </button>
        {!edit && (
          <details className="ed-downloads">
            <summary>
              <Download size={14} />
              导出
              <ChevronDown size={13} />
            </summary>
            <div>
              <a href={file(d, 'zip')} download>
                <Archive size={14} />
                素材包 ZIP
              </a>
              <a href={file(d, 'md')} download>
                <FileText size={14} />
                Markdown
              </a>
              <a href={file(d, 'txt')} download>
                <FileText size={14} />
                纯文本
              </a>
            </div>
          </details>
        )}
      </div>

      {d.error && (
        <div className="ed-warning">
          <CircleAlert size={16} />
          {d.error}
        </div>
      )}
      {d.checks.length > 0 && (
        <div className="ed-warning">
          <CircleAlert size={16} />
          <div>
            <strong>{edit ? '上一版待核对' : '审核前需核对'}</strong>
            {d.checks.map((item, i) => (
              <div key={i}>{item}</div>
            ))}
          </div>
        </div>
      )}

      {mode === 'history' ? (
        <div className="ed-history">
          {versions.map((v) => (
            <details key={v.id}>
              <summary>
                <strong>v{v.data.revision}</strong>
                <span>{v.data.title}</span>
                <small>{timestamp(v.at)}</small>
                <ChevronDown size={14} />
              </summary>
              <div className="ed-copy">{v.data.body}</div>
              {writable && v.data.revision !== d.revision && (
                <button
                  className="btn small"
                  onClick={() => {
                    change(fields(v.data))
                    pick(0)
                    setMode('edit')
                  }}
                >
                  <RotateCcw size={14} />
                  载入此版并编辑
                </button>
              )}
            </details>
          ))}
          {!versions.length && <div className="ed-note">暂无历史版本</div>}
        </div>
      ) : mode === 'edit' ? (
        <>
          {(stale || !writable) && (
            <div className="ed-warning">稿件已更新或锁定，当前编辑无法保存。请先复制需要保留的内容。</div>
          )}
          <Compose
            ui={ui}
            d={d}
            role={role}
            current={edit?.content || fields(d)}
            index={index}
            pick={pick}
            change={change}
          />
        </>
      ) : (
        <Preview ui={ui} d={d} role={d.roleSnapshot || role} index={index} pick={pick} />
      )}
      {mode !== 'history' && <Evidence ui={ui} draft={d} topics={topics} />}
      {mode === 'edit' ? (
        <div className="ed-actions">
          {(d.approvedRevision || d.status === 'scheduled') && (
            <div className="ed-note">保存会取消原审核与排期。</div>
          )}
          <div className="ed-controls">
            <button
              className="btn"
              disabled={ui.busy}
              onClick={() => {
                if (!edit || window.confirm('放弃未保存的修改？')) reset()
              }}
            >
              取消
            </button>
            <button className="btn primary" disabled={ui.busy || !writable || stale} onClick={save}>
              <Save size={15} />
              {!edit && d.slides.length ? '重新排版并送审' : '保存并送审'}
            </button>
          </div>
        </div>
      ) : mode === 'preview' ? (
        <Actions ui={ui} d={d} role={role} />
      ) : null}
    </div>
  )
}

export function Editor({ ui, id }: { ui: UI; id: string }) {
  const d = ui.data.drafts.find((v) => v.id === id)
  const role = ui.data.roles.find((r) => r.id === d?.roleId)
  if (!d || !role) return <p>找不到稿件或关联角色。</p>
  return <Workspace key={id} ui={ui} d={d} role={role} />
}
