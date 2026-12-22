import { useId, type ReactNode } from 'react'
import {
  ChevronRight,
  Inbox,
  Plus,
  Search,
  LoaderCircle,
  CircleCheck,
  CircleAlert,
  PenLine,
  Radio,
  Shield,
  FileCheck2,
  Radar,
  Settings2,
  UserRound,
  Rss,
} from 'lucide-react'
import { labels, verify, scoreFor, type Board } from '../lib/shared'
import type { Role, Topic } from '../lib/types'
import type { UI } from './ui'
export const time = (value?: string) =>
  value
    ? new Date(value).toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '尚未检查'
export function ago(value?: string) {
  if (!value) return '时间未知'
  const m = Math.floor((Date.now() - Date.parse(value)) / 60000)
  return m < 1
    ? '刚刚'
    : m < 60
      ? m + ' 分钟前'
      : m < 1440
        ? Math.floor(m / 60) + ' 小时前'
        : m < 43200
          ? Math.floor(m / 1440) + ' 天前'
          : time(value)
}
export function money(amount = 0) {
  return '$' + amount.toFixed(amount > 0 && amount < 0.01 ? 4 : 2)
}
export function sourceName(t: Topic, data: Board) {
  const e = t.evidence[0]
  return (
    data.sources.find((s) => s.id === e?.sourceId)?.name ||
    (e?.url && URL.canParse(e.url) ? new URL(e.url).hostname : '手动素材')
  )
}
export const split = (s: string) =>
  s
    .split(/[,，、;；\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
export function toggle<T>(items: T[], v: T) {
  return items.includes(v) ? items.filter((i) => i !== v) : [...items, v]
}
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <Inbox size={28} />
      <p>{children}</p>
      {action}
    </div>
  )
}
export function Field({
  label,
  hint,
  children,
}: {
  label: ReactNode
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="hint">{hint}</small>}
    </label>
  )
}
export function RowTitle({
  title,
  extra,
  children,
}: {
  title: ReactNode
  extra?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="between sectionTitle">
      <h2>
        {title}
        {extra}
      </h2>
      {children}
    </div>
  )
}
export function Btn({
  children,
  onClick,
  primary = false,
  disabled = false,
}: {
  children: ReactNode
  onClick: () => void
  primary?: boolean
  disabled?: boolean
}) {
  return (
    <button disabled={disabled} className={'btn' + (primary ? ' primary' : '')} onClick={onClick}>
      <Plus size={17} />
      {children}
    </button>
  )
}
export function Tabs({
  items,
  value,
  change,
}: {
  items: Record<string, string>
  value: string
  change: (s: string) => void
}) {
  return (
    <div className="tabs">
      {Object.entries(items).map(([k, label]) => (
        <button className={k === value ? 'selected' : ''} key={k} onClick={() => change(k)}>
          {label}
        </button>
      ))}
    </div>
  )
}
export function Filter({
  value,
  onChange,
  placeholder = '搜索',
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  return (
    <label className="filter">
      <Search size={16} />
      <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}
export function RolePick({
  data,
  id,
  onChange,
  all = true,
}: {
  data: Board
  id: string
  onChange: (id: string) => void
  all?: boolean
}) {
  return (
    <select aria-label="选择运营角色" value={id} onChange={(e) => onChange(e.target.value)}>
      {all && <option value="">全部角色</option>}
      {data.roles.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
        </option>
      ))}
    </select>
  )
}
export function Avatar({ role: r, size = 40 }: { role: Role; size?: number }) {
  const id = useId().replace(/[^\w]/g, '')
  if (r.avatar.length === 36)
    return (
      <img
        style={{ width: size, height: size, borderRadius: '28%', objectFit: 'cover' }}
        alt=""
        src={'/api/asset?id=' + r.avatar}
      />
    )
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 52 52"
      className="avatar"
      style={{ color: r.color }}
    >
      <defs>
        <linearGradient id={id} x1="0" x2=".85" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".74" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="52" height="52" rx="15" fill={'url(#' + id + ')'} />
      {r.avatar === 'bloom' ? (
        Array.from({ length: 8 }, (_, i) => (
          <ellipse
            key={i}
            cx="26"
            cy="17"
            rx="5.1"
            ry="8"
            transform={'rotate(' + 45 * i + ' 26 26)'}
            fill="white"
            opacity={0.77 + i * 0.03}
          />
        ))
      ) : r.avatar === 'stack' ? (
        [0, 1, 2].map((i) => (
          <path
            key={i}
            d="m10 19 16-9 16 9-16 9z"
            transform={'translate(0 ' + (2 - i) * 7 + ')'}
            stroke={r.color}
            fill="white"
            opacity={0.55 + i * 0.225}
          />
        ))
      ) : r.avatar === 'orbit' ? (
        Array.from({ length: 12 }, (_, i) => (
          <path
            d="M23 9.5h5.4L26 22.7l-3.8 1.2z"
            transform={'rotate(' + 30 * i + ' 26 26)'}
            fill="white"
            key={i}
          />
        ))
      ) : (
        <text x="26" y="34" textAnchor="middle" fontWeight="600" fontSize="24" fill="white">
          {r.name[0]?.toUpperCase()}
        </text>
      )}
    </svg>
  )
}
export function Active({ active, label }: { active: boolean; label?: string }) {
  return (
    <span className={'live ' + (active ? 'on' : '')}>
      <i />
      {label || (active ? '运行中' : '已暂停')}
    </span>
  )
}
export function Activity({ data, ui, limit = 100 }: { data: Board; ui: UI; limit?: number }) {
  const icons: Record<string, typeof Radar> = {
    创作: PenLine,
    采集: Radar,
    角色: UserRound,
    审核: FileCheck2,
    发布: Radio,
    异常: CircleAlert,
    备份: Shield,
    设置: Settings2,
    授权: Shield,
    信源: Rss,
  }
  const shown = data.logs.slice(0, limit)
  return shown.length ? (
    <div className="timeline">
      {shown.map((entry) => {
        const Icon = icons[entry.kind] || CircleCheck
        const draft = data.drafts.find((d) => d.id === entry.entityId),
          role = data.roles.find((r) => r.id === entry.roleId)
        const view = draft
          ? () => ui.open({ kind: 'draft', id: draft.id })
          : role
            ? () => ui.open({ kind: 'role', role })
            : undefined
        return (
          <button key={entry.id} className={'activity a' + entry.kind} disabled={!view} onClick={view}>
            <span className="eventIcon">
              <Icon size={14} />
            </span>
            <span>
              <span>{entry.message}</span>
              <small>
                {entry.actor} · {ago(entry.at)}
              </small>
            </span>
          </button>
        )
      })}
    </div>
  ) : (
    <Empty>暂无动态</Empty>
  )
}
export function TopicLine({
  ui,
  t,
  roleId = '',
  full = false,
}: {
  ui: UI
  t: Topic
  roleId?: string
  full?: boolean
}) {
  const best = scoreFor(t, roleId),
    chosen = roleId || Object.keys(t.scores).find((id) => t.scores[id] === best)
  const r = ui.data.roles.find((r) => r.id === chosen)
  return (
    <button className="topicLine" onClick={() => ui.open({ kind: 'topic', id: t.id, roleId: chosen })}>
      <span className={'score ' + best.status}>{best.value}</span>
      <span className="grow">
        <strong>{t.title}</strong>
        {full && <span className="summary">{t.summary}</span>}
        <small>
          {sourceName(t, ui.data)}
          <b>·</b>
          {ago(t.evidence[0]?.publishedAt || t.createdAt)}
          {t.evidence.length > 1 && (
            <>
              <b>·</b>
              {t.evidence.length} 份证据
            </>
          )}
          {t.verification !== 'verified' && <span className="warn">{verify[t.verification]}</span>}
          {full && <span className="tag">{labels[best.status]}</span>}
        </small>
      </span>
      {r && (
        <span className="roleLabel" style={{ color: r.color }}>
          {r.name}
        </span>
      )}
      <ChevronRight size={16} className="muted" />
    </button>
  )
}
export function Loading() {
  return <LoaderCircle size={17} className="spin" />
}
