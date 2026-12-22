'use client'

import { useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clock3,
  Database,
  History,
  ImagePlus,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { UI } from './ui'
import type { Role, Score } from '../lib/types'
import { dims, formats, isX, labels, modes, newRole, presets, rhythms } from '../lib/shared'
import { roleSchema } from '../lib/validation'
import { Avatar, Empty, Field, money, split, time, toggle } from './common'
import './role.css'

const sections = { role: '角色', source: '信源与选题', creation: '创作', operations: '运营', memory: '记忆' }
type Tab = keyof typeof sections
type Trial = {
  priority: number
  candidate: number
  archive: number
  excluded: number
  cost: number
  rows: { id: string; title: string; score: Score }[]
}
type Version = { id: string; at: string; data: Role }
type Patch = (value: Partial<Role>) => void
type Context = { r: Role; ui: UI; change: Patch }
const example =
  '你是一个面向中文独立开发者的 AI 工具情报号。每天关注 AI、Copilot、开源项目和模型更新，优先寻找英文和日文的一手信息。不要报道融资新闻和营销软文。写作风格简洁，避免夸张标题。配图采用深色背景和瑞士平面设计风格。'
const weekdays = ['日', '一', '二', '三', '四', '五', '六']
const options = <K extends string>(items: Record<K, string>) =>
  Object.entries(items).map(([id, name]) => (
    <option key={id} value={id}>
      {String(name)}
    </option>
  ))

function Words({
  label,
  hint,
  words,
  update,
  placeholder,
}: {
  label: string
  hint?: string
  words: string[]
  update: (list: string[]) => void
  placeholder?: string
}) {
  const [value, setValue] = useState(words.join('，'))
  return (
    <Field label={label} hint={hint}>
      <input
        value={value}
        placeholder={placeholder || '多个词之间用逗号分隔'}
        onChange={(e) => {
          setValue(e.target.value)
          update([...new Set(split(e.target.value))])
        }}
      />
    </Field>
  )
}

function Num({
  label,
  value,
  min = 0,
  max,
  step = 1,
  update,
}: {
  label: string
  value: number
  min?: number
  max: number
  step?: number
  update: (v: number) => void
}) {
  return (
    <Field label={label}>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => update(e.target.valueAsNumber)}
      />
    </Field>
  )
}

function Section({ name, extra, children }: { name: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <details className="rf-section">
      <summary>
        {name}
        <small>{extra}</small>
        <ChevronDown size={16} />
      </summary>
      <div className="rf-stack">{children}</div>
    </details>
  )
}

function AssetPick({
  r,
  ui,
  change,
  field,
  label,
}: { field: 'avatar' | 'logo' | 'referenceImage' | 'font'; label: string } & Context) {
  const font = field === 'font',
    chosen = r[field]
  const assets = ui.data.assets.filter((a) => a.mime.startsWith(font ? 'font/' : 'image/'))
  const upload = useRef<HTMLInputElement>(null)
  const custom = Boolean(chosen && !assets.some((a) => a.id === chosen))
  return (
    <div className="rf-asset">
      <label>
        {label}
        <select
          value={chosen || ''}
          onChange={(e) =>
            change({ [field]: e.target.value || (font ? '' : field === 'avatar' ? 'orbit' : undefined) })
          }
        >
          <option value="">{font ? '系统默认字体' : field === 'avatar' ? '默认头像' : '不使用'}</option>
          {custom && (
            <option value={chosen}>{font && !/^[\da-f-]{36}$/i.test(chosen!) ? chosen : '当前选择'}</option>
          )}
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <input
        hidden
        ref={upload}
        type="file"
        accept={font ? '.ttf,.otf' : 'image/jpeg,image/png,image/webp,image/avif'}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file)
            ui.upload(file, r.id)
              .then((id) => {
                if (id) change({ [field]: id })
              })
              .catch(() => {})
        }}
      />
      <button className="btn" onClick={() => upload.current?.click()} aria-label={'上传' + label}>
        <Upload size={15} />
        上传
      </button>
    </div>
  )
}

function Profile({ r, ui, change, generate }: { generate: () => void } & Context) {
  return (
    <>
      <div className="rf-prompt">
        <div className="between">
          <label htmlFor="rf-prompt">
            <Sparkles size={16} />
            运营提示词
          </label>
          {!r.prompt && (
            <button className="rf-link" onClick={() => change({ prompt: example })}>
              填入示例
            </button>
          )}
        </div>
        <textarea
          id="rf-prompt"
          rows={5}
          maxLength={12000}
          value={r.prompt}
          onChange={(e) => change({ prompt: e.target.value })}
          placeholder="描述你想要的账号。写给谁看，关注什么，排除什么，用什么语气写？"
        />
        <div className="between">
          <small>
            {ui.data.configured.includes('openai') ? '使用 AI 提取选题和风格' : '本地解析，可逐项调整'}
          </small>
          <button className="btn primary small" disabled={!r.prompt.trim()} onClick={generate}>
            <Sparkles size={14} />
            生成规则
          </button>
        </div>
      </div>
      <div className="rf-name">
        <Avatar role={r} size={49} />
        <Field label="角色名称">
          <input
            value={r.name}
            placeholder="例如 AI Frontier"
            maxLength={60}
            onChange={(e) => change({ name: e.target.value })}
          />
        </Field>
      </div>
      <Field label="账号定位">
        <input
          value={r.positioning}
          onChange={(e) => change({ positioning: e.target.value })}
          placeholder="例如 全球 AI 开发工具情报"
        />
      </Field>
      <Field label="目标读者">
        <input value={r.audience} onChange={(e) => change({ audience: e.target.value })} />
      </Field>
      <Field label="运营目标">
        <input value={r.goal} onChange={(e) => change({ goal: e.target.value })} />
      </Field>
      <Section name="头像与标识">
        <div className="rf-avatars">
          {['orbit', 'bloom', 'stack', 'letter'].map((avatar, i) => (
            <button
              key={avatar}
              aria-label={['轨道头像', '花瓣头像', '层叠头像', '首字头像'][i]}
              aria-pressed={r.avatar === avatar}
              onClick={() => change({ avatar })}
            >
              <Avatar role={{ ...r, avatar }} size={40} />
            </button>
          ))}
        </div>
        <AssetPick field="avatar" label="图片头像" r={r} ui={ui} change={change} />
      </Section>
    </>
  )
}

function Sources({
  r,
  ui,
  change,
  selected,
  pick,
}: { selected: string[]; pick: (v: string[]) => void } & Context) {
  const sum = r.weights.reduce((a, b) => a + b, 0)
  return (
    <>
      <div className="rf-heading">
        <Database size={16} />
        已关联 {selected.length} 个信源
      </div>
      <div className="rf-sources">
        {ui.data.sources.map((s) => (
          <label key={s.id}>
            <input
              type="checkbox"
              checked={selected.includes(s.id)}
              onChange={() => pick(toggle(selected, s.id))}
            />
            <span>
              {s.name}
              <small>{s.type === 'search' ? s.query : s.url}</small>
            </span>
            <small>
              {!s.active ? '已停用' : s.type === 'search' ? '自主搜索' : s.type === 'rss' ? 'RSS' : '网站'}
            </small>
          </label>
        ))}
        {!ui.data.sources.length && <p>暂无信源，可保存后到信源管理中添加。</p>}
      </div>
      <small>可同时关联多个网站、RSS 和搜索任务。未关联时仍可手动添加素材。</small>
      <Words
        label="关键词"
        words={r.keywords}
        hint="可用逗号分隔多个词。配置后未命中任何关键词的内容会归档。"
        update={(keywords) => change({ keywords })}
        placeholder="AI，Copilot，模型更新"
      />
      <Words
        label="排除词"
        words={r.exclude}
        update={(exclude) => change({ exclude })}
        placeholder="融资，软文"
      />
      <div className="rf-grid">
        <Num
          label="时效范围（小时）"
          min={1}
          max={87600}
          value={r.maxAgeHours}
          update={(maxAgeHours) => change({ maxAgeHours })}
        />
        <Num
          label="最低可信度（0–100）"
          max={100}
          value={r.minTrust}
          update={(minTrust) => change({ minTrust })}
        />
      </div>
      <Section name="评分权重" extra={sum === 100 ? '合计 100 分' : '权重之和需为 100'}>
        <div className="rf-grid">
          {r.weights.map((value, i) => (
            <Num
              label={dims[i]}
              value={value}
              key={i}
              max={100}
              update={(weight) => change({ weights: r.weights.map((v, j) => (i === j ? weight : v)) })}
            />
          ))}
        </div>
        <div className="between">
          <small className={sum === 100 ? '' : 'rf-warning'}>
            当前合计 {Number.isFinite(sum) ? sum : '—'} / 100
          </small>
          <button className="rf-link" onClick={() => change({ weights: newRole().weights })}>
            恢复默认权重
          </button>
        </div>
        <small>85 分起优先创作，70–84 分进入候选。排除词、时效与可信度为硬性条件。</small>
      </Section>
    </>
  )
}

function Creation(ctx: Context) {
  const { r, change } = ctx
  return (
    <>
      <div className="rf-heading">默认成品格式</div>
      <div className="rf-choice">
        {(Object.keys(formats) as Role['channels']).map((f) => (
          <button
            key={f}
            aria-pressed={r.channels.includes(f)}
            onClick={() => change({ channels: toggle(r.channels, f) })}
          >
            {r.channels.includes(f) && <Check size={14} />}
            {formats[f]}
          </button>
        ))}
      </div>
      <small>可多选，日报默认使用第一个选中的格式。Instagram 支持素材导出。</small>
      <div className="rf-grid">
        <Field label="成稿语言">
          <select value={r.language} onChange={(e) => change({ language: e.target.value })}>
            {[...new Set(['中文', '英文', '日文', r.language])].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </Field>
        <Num
          label="目标篇幅（字）"
          min={20}
          max={10000}
          value={r.length}
          update={(length) => change({ length })}
        />
      </div>
      <Field label="写作风格">
        <textarea rows={2} value={r.style} onChange={(e) => change({ style: e.target.value })} />
      </Field>
      <Field label="内容结构">
        <input value={r.structure} onChange={(e) => change({ structure: e.target.value })} />
      </Field>
      <Words label="禁用表达" words={r.banned} update={(banned) => change({ banned })} />
      <Field label="参考作品">
        <textarea
          rows={3}
          value={r.reference}
          placeholder="粘贴希望借鉴的行文片段"
          onChange={(e) => change({ reference: e.target.value })}
        />
      </Field>
      <div className="rf-heading">
        <ImagePlus size={15} />
        品牌视觉
      </div>
      <div className="rf-color">
        <input
          type="color"
          aria-label="品牌色"
          value={r.color}
          onChange={(e) => change({ color: e.target.value })}
        />
        <span>{r.color}</span>
        {['#6256dc', '#15987b', '#f07443', '#2981c1', '#d3477b', '#283347'].map((color) => (
          <button
            key={color}
            aria-label={color}
            style={{ background: color }}
            onClick={() => change({ color })}
          >
            {r.color === color && <Check size={15} />}
          </button>
        ))}
      </div>
      <Field label="视觉风格与生图提示词">
        <textarea rows={3} value={r.visual} onChange={(e) => change({ visual: e.target.value })} />
      </Field>
      <Field label="图文配图方式" hint="AI 模式会在每次生成稿件时调用图片服务，按角色预算和次数限制执行。">
        <select
          value={r.imagePolicy || 'template'}
          onChange={(e) => change({ imagePolicy: e.target.value as Role['imagePolicy'] })}
        >
          <option value="template">品牌模板 · 可手动重绘</option>
          <option value="cover">AI 生成封面</option>
          <option value="all">AI 生成每页配图</option>
        </select>
      </Field>
      <Section name="字体、标志与参考图">
        <AssetPick {...ctx} label="品牌字体" field="font" />
        <AssetPick {...ctx} label="品牌 Logo" field="logo" />
        <AssetPick {...ctx} label="生图参考" field="referenceImage" />
        <small>AI 重绘时会向图片服务发送选中的参考图。文字与标志由本地排版引擎处理。</small>
      </Section>
    </>
  )
}

function Operations({ r, change, ui }: Context) {
  const [slot, setSlot] = useState('')
  function cadence(k: Role['rhythms'][number]) {
    const next = toggle(r.rhythms, k)
    const asPreset = Math.max(0, ...r.rhythms.map((v) => presets[v][2]))
    change({
      rhythms: next,
      ...(next.length && (r.dailyLimit === asPreset || !r.rhythms.length)
        ? { dailyLimit: Math.max(...next.map((v) => presets[v][2])) }
        : {}),
    })
  }
  const formatMins = (n: number) => (n >= 1440 ? '每天' : n >= 60 ? `${n / 60} 小时` : `${n} 分钟`)
  return (
    <>
      <label className="rf-toggle">
        <input type="checkbox" checked={r.active} onChange={(e) => change({ active: e.target.checked })} />
        启用此角色
      </label>
      <Field label="发布策略">
        <select
          value={r.mode}
          onChange={(e) => change({ mode: e.target.value as Role['mode'], automatedLabel: false })}
        >
          {options(modes)}
        </select>
      </Field>
      {r.mode === 'auto' && (
        <div className="rf-consent">
          <label className="rf-toggle">
            <input
              type="checkbox"
              checked={r.automatedLabel}
              onChange={(e) => change({ automatedLabel: e.target.checked })}
            />
            已为 X 账号设置自动化标签并关联管理者，允许自动发布。
          </label>
          <small>仅限开启了 X 格式且通过独立检查的官方高分选题。二手信息仍须人工审核。</small>
        </div>
      )}
      {r.mode !== 'create' && (!ui.data.connections[r.id] || !r.channels.some(isX)) && (
        <small>未连接 X 或未选 X 格式时，可继续创作、审核与导出。</small>
      )}
      <div className="rf-heading">运营节奏</div>
      <div className="rf-rhythms">
        {(Object.keys(rhythms) as Role['rhythms']).map((k) => (
          <button key={k} aria-pressed={r.rhythms.includes(k)} onClick={() => cadence(k)}>
            <span>
              {rhythms[k]} {r.rhythms.includes(k) && <Check size={14} />}
            </span>
            <small>检查 {formatMins(presets[k][0])}</small>
            <small>搜索 {formatMins(presets[k][1])}</small>
          </button>
        ))}
      </div>
      <small>可叠加日报。共享信源按最快节奏检查，可在信源管理单独指定间隔。</small>
      <div className="rf-grid">
        <Num
          label="每日产出上限"
          min={1}
          max={100}
          value={r.dailyLimit}
          update={(dailyLimit) => change({ dailyLimit })}
        />
        <Num
          label="最小发帖间隔（分钟）"
          max={1440}
          value={r.minInterval}
          update={(minInterval) => change({ minInterval })}
        />
      </div>
      <Section name="运营时间" extra={r.timezone}>
        <Field label="时区">
          <input list="rf-zones" value={r.timezone} onChange={(e) => change({ timezone: e.target.value })} />
          <datalist id="rf-zones">
            {['UTC', ...Intl.supportedValuesOf('timeZone')].map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </Field>
        <div className="rf-heading">运营星期</div>
        <div className="rf-days">
          {[1, 2, 3, 4, 5, 6, 0].map((i) => (
            <button
              key={i}
              aria-label={'星期' + weekdays[i]}
              aria-pressed={r.weekdays.includes(i)}
              onClick={() => change({ weekdays: toggle(r.weekdays, i) })}
            >
              {weekdays[i]}
            </button>
          ))}
        </div>
        <div className="rf-grid">
          <Field label="静默开始">
            <input
              type="time"
              value={r.quietStart}
              onChange={(e) => change({ quietStart: e.target.value })}
            />
          </Field>
          <Field label="静默结束">
            <input type="time" value={r.quietEnd} onChange={(e) => change({ quietEnd: e.target.value })} />
          </Field>
        </div>
        <small>开始和结束相同时关闭静默。未设置固定时间时，系统选择下个可用时段。</small>
        <div className="rf-asset">
          <label>
            固定发布时间
            <input type="time" value={slot} onChange={(e) => setSlot(e.target.value)} />
          </label>
          <button
            className="btn"
            disabled={!slot || r.times.includes(slot) || r.times.length >= 48}
            onClick={() => {
              change({ times: [...r.times, slot].sort() })
              setSlot('')
            }}
          >
            <Plus size={15} />
            添加
          </button>
        </div>
        {!!r.times.length && (
          <div className="rf-choice">
            {r.times.map((t) => (
              <button key={t} onClick={() => change({ times: toggle(r.times, t) })}>
                {t}
                <X size={14} />
              </button>
            ))}
          </div>
        )}
      </Section>
      <Section name="预算与调用次数" extra={money(r.dailyBudget) + ' / 日'}>
        <div className="rf-grid">
          <Num
            label="每日预算（美元）"
            value={r.dailyBudget}
            max={100000}
            step={0.01}
            update={(dailyBudget) => change({ dailyBudget })}
          />
          <Num
            label="每月预算（美元）"
            value={r.monthlyBudget}
            max={100000}
            step={0.01}
            update={(monthlyBudget) => change({ monthlyBudget })}
          />
          <Num
            label="每日搜索上限"
            value={r.searchLimit}
            max={200}
            update={(searchLimit) => change({ searchLimit })}
          />
          <Num
            label="每日生图上限"
            value={r.imageLimit}
            max={100}
            update={(imageLimit) => change({ imageLimit })}
          />
          <Num
            label="搜索深度（1–5）"
            value={r.searchDepth}
            min={1}
            max={5}
            update={(searchDepth) => change({ searchDepth })}
          />
        </div>
        <small>达到 80% 时提醒。额度耗尽后，已生成的内容仍可编辑与导出。</small>
      </Section>
    </>
  )
}

function Memory({ r, ui, change, restore }: { restore: (v: Role) => void } & Context) {
  const [pref, setPref] = useState('')
  const [versions, show] = useState<Version[]>()
  return (
    <>
      {r.id && (
        <div className="rf-stack">
          <div className="between">
            <div className="rf-heading">
              <History size={16} />
              策略历史
            </div>
            <button
              className="btn small"
              onClick={() =>
                ui
                  .run<Version[]>('versions', { id: r.id })
                  .then(show)
                  .catch(() => {})
              }
            >
              查看版本
            </button>
          </div>
          {versions?.map((v, i) => (
            <Section key={v.id} name={time(v.at)} extra={i === 0 ? '当前版本' : v.data.name}>
              <p>{v.data.prompt || v.data.positioning || '未填写运营提示词'}</p>
              <small>关键词 · {v.data.keywords.join('、') || '按定位匹配'}</small>
              <small>恢复后保留当前记忆、预算、信源与发布权限。保存后生效。</small>
              <button disabled={!ui.admin} className="btn small" onClick={() => restore(v.data)}>
                <RotateCcw size={14} />
                载入此版策略
              </button>
            </Section>
          ))}
          {versions && !versions.length && <small>暂无历史记录</small>}
        </div>
      )}
      <div className="rf-heading">运营记忆 · {r.memory.length}</div>
      <small>记录采用的选题、标题改动和退回原因。AI 写作会参考最近的记录。</small>
      {ui.admin && (
        <div className="rf-asset">
          <label>
            手动补充
            <input
              value={pref}
              maxLength={1000}
              onChange={(e) => setPref(e.target.value)}
              placeholder="例如 发布更新时优先注明适用地区"
            />
          </label>
          <button
            className="btn"
            disabled={!pref.trim() || r.memory.length >= 100}
            onClick={() => {
              change({ memory: [pref.trim(), ...r.memory] })
              setPref('')
            }}
          >
            <Plus size={15} />
            添加
          </button>
        </div>
      )}
      {r.memory.map((entry, i) => (
        <div className="rf-memory" key={i}>
          <span>{entry}</span>
          {ui.admin && (
            <button
              className="icon"
              aria-label={'移除记忆 ' + (i + 1)}
              onClick={() => change({ memory: r.memory.filter((_, j) => i !== j) })}
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      ))}
      {!r.memory.length && <Empty>该角色还没有运营记忆</Empty>}
    </>
  )
}

function TrialPanel({ result, back }: { result: Trial; back: () => void }) {
  const [filter, pick] = useState('')
  const rows = result.rows.filter((t) => !filter || t.score.status === filter)
  return (
    <div className="rf-stack">
      <div className="between">
        <button className="rf-link" onClick={back}>
          <ArrowLeft size={15} />
          返回设置
        </button>
        <small>近 7 天 · {result.rows.length} 条素材</small>
      </div>
      <div className="rf-counts">
        {(Object.keys(labels) as Score['status'][]).map((k) => (
          <button key={k} aria-pressed={filter === k} onClick={() => pick(filter === k ? '' : k)}>
            <small>{labels[k]}</small>
            <strong>{result[k]}</strong>
          </button>
        ))}
      </div>
      <div className="rf-note">
        按示例费率，优先稿件的写作费约 {money(result.cost)}。试跑仅分析已有素材，不执行创作或发布。
      </div>
      {rows.map(({ id, title, score }) => (
        <details className="rf-section" key={id}>
          <summary>
            <span className={'score ' + score.status}>{score.value}</span>
            <span className="grow">{title}</span>
            <small>{labels[score.status]}</small>
            <ChevronDown size={15} />
          </summary>
          <div className="rf-stack">
            {score.reasons.map((reason, i) => (
              <div className="rf-reason" key={i}>
                {i < 6 && (
                  <strong>
                    {dims[i]} {score.parts[i]}
                  </strong>
                )}
                <span>{reason}</span>
              </div>
            ))}
            {!!score.similar.length && <small>相似选题 · {score.similar.join('、')}</small>}
          </div>
        </details>
      ))}
      {!rows.length && <Empty>{result.rows.length ? '没有此类结果' : '素材库还没有近七天的资料'}</Empty>}
    </div>
  )
}

const keys: Partial<Record<keyof Role, Tab>> = {
  weights: 'source',
  minTrust: 'source',
  maxAgeHours: 'source',
  keywords: 'source',
  exclude: 'source',
  language: 'creation',
  length: 'creation',
  banned: 'creation',
  color: 'creation',
  channels: 'creation',
  structure: 'creation',
  visual: 'creation',
  reference: 'creation',
  style: 'creation',
  memory: 'memory',
  prompt: 'role',
  name: 'role',
  audience: 'role',
  goal: 'role',
  positioning: 'role',
}

function RoleSettings({ ui, role }: { ui: UI; role?: Role }) {
  const [r, set] = useState<Role>(() => ({
    ...newRole(),
    ...role,
    ...(!role?.id ? { mode: 'review' as const, automatedLabel: false } : {}),
  }))
  const [tab, switchTab] = useState<Tab>('role')
  const [sourceIds, setSources] = useState(() =>
    ui.data.sources.filter((s) => s.roleIds.includes(r.id)).map((s) => s.id),
  )
  const [trial, display] = useState<Trial>()
  const [generated, mark] = useState(false)
  const [error, warn] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const affected = ui.data.drafts.filter(
    (d) =>
      d.roleId === r.id && d.approvedRevision && !['published', 'sending', 'uncertain'].includes(d.status),
  ).length
  const change: Patch = (patch) => {
    set((prev) => ({ ...prev, ...patch }))
    if (patch.prompt !== undefined) mark(false)
    warn('')
    ui.dirty(true)
  }
  const toTop = () => requestAnimationFrame(() => root.current?.scrollIntoView({ block: 'start' }))
  const go = (key: Tab) => {
    switchTab(key)
    display(undefined)
    toTop()
  }
  const failure = (where: Tab, message: string) => {
    go(where)
    warn(message)
  }
  const validate = (test: boolean) => {
    const parsed = roleSchema.safeParse({ ...r, name: r.name.trim() || (test ? '试跑角色' : '') })
    if (!parsed.success) {
      const name = parsed.error.issues[0].path[0] as keyof Role
      const messages: Partial<Record<keyof Role, string>> = {
        name: '请填写角色名称',
        channels: '请至少选择一种成品格式',
        weights: '请把六项权重调整为合计 100 分',
        timezone: '请在运营时间里填写有效时区',
        weekdays: '请至少选择一个运营日',
        rhythms: '请至少选择一种运营节奏',
        length: '目标篇幅请填 20–10000 字',
        maxAgeHours: '时效范围请填 1–87600 小时',
        minTrust: '最低可信度请填 0–100',
        dailyLimit: '每日产出上限请填 1–100',
        minInterval: '最小间隔请填 0–1440 分钟',
        searchLimit: '每日搜索上限请填 0–200',
        imageLimit: '每日生图上限请填 0–100',
        searchDepth: '搜索深度请填 1–5',
        dailyBudget: '每日预算请填 0–100000 美元',
        monthlyBudget: '每月预算请填 0–100000 美元',
      }
      failure(keys[name] || 'operations', messages[name] || '请检查此页的必填项、长度和数值范围')
      return
    }
    if (!test && r.mode === 'auto' && !r.automatedLabel) {
      failure('operations', '启用自动发布前请先确认 X 账号标签和管理者关联')
      return
    }
    return parsed.data
  }
  const generate = () => {
    ui.run<Partial<Role>>('compile', { id: r.id, prompt: r.prompt })
      .then((result) => {
        const name =
          r.name.trim() ||
          result.name ||
          result.positioning
            ?.replace(/^面向[^的]+的/, '')
            .split(/[，。；,]/)[0]
            .trim()
            .slice(0, 28) ||
          '新运营角色'
        change({ ...result, name })
        mark(true)
      })
      .catch(() => {})
  }
  const save = () => {
    const next = validate(false)
    if (!next) return
    ui.run(
      'role',
      { role: next, basePrompt: role?.prompt, baseMemory: role?.memory, sourceIds },
      r.id ? '角色设置已保存' : '运营角色已创建',
    )
      .then(() => {
        ui.dirty(false)
        ui.close()
      })
      .catch(() => {})
  }
  const test = () => {
    const next = validate(true)
    if (next)
      ui.run<Trial>('trial', { role: next, sourceIds })
        .then((result) => {
          display(result)
          toTop()
        })
        .catch(() => {})
  }
  const restore = (v: Role) => {
    const {
      name,
      avatar,
      positioning,
      audience,
      goal,
      prompt,
      keywords,
      exclude,
      maxAgeHours,
      minTrust,
      weights,
      language,
      style,
      length,
      structure,
      banned,
      reference,
      color,
      font,
      visual,
      logo,
      referenceImage,
      channels,
      rhythms,
      timezone,
      weekdays,
      quietStart,
      quietEnd,
      times,
      minInterval,
      dailyLimit,
    } = v
    change({
      name,
      avatar,
      positioning,
      audience,
      goal,
      prompt,
      keywords,
      exclude,
      maxAgeHours,
      minTrust,
      weights,
      language,
      style,
      length,
      structure,
      banned,
      reference,
      color,
      font,
      visual,
      logo,
      referenceImage,
      channels,
      rhythms,
      timezone,
      weekdays,
      quietStart,
      quietEnd,
      times,
      minInterval,
      dailyLimit,
    })
    go('role')
    ui.notice('已载入历史策略，保存后生效')
  }
  const ctx = { r, ui, change }
  return (
    <div className="rf" ref={root}>
      {trial ? (
        <TrialPanel result={trial} back={() => go(tab)} />
      ) : (
        <>
          <div className="rf-tabs">
            {(Object.keys(sections) as Tab[]).map((k) => (
              <button key={k} aria-pressed={tab === k} onClick={() => go(k)}>
                {sections[k]}
              </button>
            ))}
          </div>
          {!!error && (
            <div className="rf-warning">
              <CircleAlert size={16} />
              {error}
            </div>
          )}
          {!ui.admin && <small>仅管理员可保存角色设置。</small>}
          <fieldset disabled={ui.busy || (!ui.admin && tab !== 'memory')} className="rf-stack">
            {tab === 'role' && (
              <>
                <Profile {...ctx} generate={generate} />
                <button className="rf-next" onClick={() => go('source')}>
                  <span>
                    {generated ? '已生成规则 · ' : ''}
                    {r.keywords.length} 个关键词 · {sourceIds.length} 个信源
                  </span>
                  调整选题 <ChevronRight size={15} />
                </button>
              </>
            )}
            {tab === 'source' && (
              <Sources
                {...ctx}
                selected={sourceIds}
                pick={(ids) => {
                  setSources(ids)
                  ui.dirty(true)
                }}
              />
            )}
            {tab === 'creation' && <Creation {...ctx} />}
            {tab === 'operations' && <Operations {...ctx} />}
            {tab === 'memory' && <Memory {...ctx} restore={restore} />}
          </fieldset>
        </>
      )}
      {ui.canEdit && (
        <div className="rf-bar">
          {!!affected && <small>保存会让 {affected} 篇已通过的稿件重新进入审核。</small>}
          <div className="between">
            <span>
              <Clock3 size={14} />
              {r.active ? modes[r.mode] : '已暂停'} · {r.dailyLimit || 0} 条/日
            </span>
            <div className="row">
              {trial ? (
                <button className="btn" onClick={() => go(tab)}>
                  调整规则
                </button>
              ) : (
                <button className="btn" onClick={test} disabled={ui.busy}>
                  <Play size={14} />
                  试跑 7 天
                </button>
              )}
              {ui.admin && (
                <button className="btn primary" disabled={ui.busy} onClick={save}>
                  <Save size={15} />
                  {r.id ? '保存设置' : '创建角色'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function RoleForm({ ui, role }: { ui: UI; role?: Role }) {
  return <RoleSettings key={role?.id || 'new'} ui={ui} role={role} />
}
