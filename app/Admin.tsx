import { useState, type FormEvent } from 'react'
import {
  Rss,
  Globe,
  Search,
  RefreshCw,
  Trash2,
  Download,
  Upload,
  Unlink2,
  Link2,
  UserPlus,
  Settings2,
  LogOut,
} from 'lucide-react'
import type { Source, Trust } from '../lib/types'
import type { UI } from './ui'
import { newSource, presets, permission } from '../lib/shared'
import {
  Field,
  Avatar,
  Active,
  money,
  Empty,
  Filter,
  RolePick,
  Tabs,
  Loading,
  toggle,
  time,
  ago,
} from './common'
const trusts = { official: '官方一手', media: '可信媒体', unknown: '待核实' }
const names = { site: '指定网站', rss: 'RSS 订阅', search: '自主搜索' }
const icons = { site: Globe, rss: Rss, search: Search }
export function Sources({ ui }: { ui: UI }) {
  const { data: w } = ui,
    [r, role] = useState(''),
    [q, search] = useState(''),
    [loading, set] = useState('')
  const sources = w.sources.filter(
    (s) =>
      (!r || s.roleIds.includes(r)) && (s.name + s.url + s.query).toLowerCase().includes(q.toLowerCase()),
  )
  const check = (s: Source) => {
    set(s.id)
    ui.run<string[]>('check', { id: s.id })
      .then((ids) => ui.notice(ids.length ? '已更新 ' + ids.length + ' 个事件' : '已完成检查，暂无变化'))
      .catch(() => {})
      .finally(() => set(''))
  }
  const recommendations = [...new Set(sources.flatMap((s) => s.recommendations || []))].filter(
    (url) => !w.sources.some((s) => s.url.startsWith(url + '/') || s.url === url),
  )
  return (
    <div className="stack">
      <div className="between filters">
        <div className="row">
          <RolePick data={w} id={r} onChange={role} />
          <Filter placeholder="搜索信源" value={q} onChange={search} />
        </div>
        <span className="hint">
          {sources.filter((s) => s.active && !s.error).length} 个正常 ·{' '}
          {sources.filter((s) => !!s.error).length} 个异常
        </span>
      </div>
      <div className="panel">
        {sources.map((s) => {
          const Icon = icons[s.type]
          return (
            <div key={s.id} className="sourceRow">
              <div className="row grow">
                <span className={'sourceIcon ' + s.type}>
                  <Icon size={22} />
                </span>
                <div className="grow">
                  <h3>{s.name}</h3>
                  <div className="hint ellipsis">{s.query || s.url}</div>
                </div>
              </div>
              <div className="sourceStatus">
                <Active
                  active={s.active && !s.error}
                  label={s.error ? '检查异常' : s.active ? '已启用' : '已暂停'}
                />
                <small>
                  {names[s.type]} · {trusts[s.trust]}
                </small>
              </div>
              <div>
                <div>每 {s.frequencyMinutes} 分钟</div>
                <small title={time(s.lastCheck)}>
                  {s.lastCheck ? ago(s.lastCheck) + '检查' : '等待首次检查'} · {s.roleIds.length} 个角色
                </small>
              </div>
              <div className="row">
                {ui.canEdit && (
                  <button className="btn small" disabled={ui.busy} onClick={() => check(s)}>
                    {loading === s.id ? <Loading /> : <RefreshCw size={14} />}检查
                  </button>
                )}
                {ui.admin && (
                  <button
                    className="icon"
                    title="设置信源"
                    onClick={() => ui.open({ kind: 'source', source: s })}
                  >
                    <Settings2 size={18} />
                  </button>
                )}
              </div>
              {s.error && <div className="warn">{s.error}</div>}
            </div>
          )
        })}
        {!sources.length && <Empty>没有匹配的信源</Empty>}
      </div>
      {recommendations.length > 0 && (
        <div className="panel padded stack">
          <h3>搜索发现的候选网站</h3>
          {recommendations.map((url) => (
            <div key={url} className="between">
              <span>{url}</span>
              {ui.admin && (
                <button
                  className="btn small"
                  onClick={() =>
                    ui.open({ kind: 'source', source: { ...newSource(), url, name: new URL(url).hostname } })
                  }
                >
                  添加监控
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
export function SourceForm({ ui, source }: { ui: UI; source?: Source }) {
  const [s, set] = useState(source || { ...newSource(), roleIds: ui.data.roles.slice(0, 1).map((r) => r.id) })
  const assign = (x: Partial<Source>) => {
    ui.dirty(true)
    set({ ...s, ...x })
  }
  const suggest = (roles: string[], search: boolean) =>
    Math.min(
      ...ui.data.roles
        .filter((r) => roles.includes(r.id))
        .flatMap((r) => r.rhythms.map((k) => presets[k][search ? 1 : 0])),
      1440,
    )
  const isSearch = s.type === 'search'
  function save(e: FormEvent) {
    e.preventDefault()
    ui.run('source', { source: s }, '信源已保存')
      .then(() => {
        ui.dirty(false)
        ui.close()
      })
      .catch(() => {})
  }
  return (
    <form className="stack" onSubmit={save}>
      <div className="tabs">
        {Object.entries(names).map(([k, v]) => (
          <button
            key={k}
            type="button"
            className={s.type === k ? 'selected' : ''}
            onClick={() =>
              assign({
                type: k as Source['type'],
                frequencyMinutes: suggest(s.roleIds, k === 'search'),
                trust: 'unknown',
              })
            }
          >
            {v}
          </button>
        ))}
      </div>
      <Field label="信源名称">
        <input
          required
          placeholder="给信源起一个易记的名字"
          value={s.name}
          onChange={(e) => assign({ name: e.target.value })}
        />
      </Field>
      {isSearch ? (
        <Field
          label="希望找到什么"
          hint={
            ui.data.configured.includes('tavily')
              ? '使用 Tavily 搜索，次数和费用计入首个处于运营时段的关联角色。'
              : '请先在系统设置中配置 Tavily 密钥，未配置时自动搜索暂停。'
          }
        >
          <textarea
            required
            rows={4}
            placeholder="例如，寻找近期上线、有真实付费用户的独立开发工具"
            value={s.query || ''}
            onChange={(e) => assign({ query: e.target.value })}
          />
        </Field>
      ) : (
        <>
          <Field
            label={s.type === 'site' ? '网站地址' : '订阅地址'}
            hint="只允许公开 HTTP 和 HTTPS 网站。页面没有变化时会跳过重复采集。"
          >
            <input
              type="url"
              required
              placeholder="https://"
              value={s.url}
              onChange={(e) => assign({ url: e.target.value })}
            />
          </Field>
          <div className="grid2">
            <Field label="限制路径（可选）">
              <input
                value={s.path || ''}
                placeholder="/updates"
                onChange={(e) => assign({ path: e.target.value })}
              />
            </Field>
            <Field label="监控区域（CSS 选择器）">
              <input
                placeholder="article"
                value={s.selector || ''}
                onChange={(e) => assign({ selector: e.target.value })}
              />
            </Field>
          </div>
          <Field label="来源可信度" hint="只有自有或已核对身份的原始发布站点才应标为官方。">
            <select value={s.trust} onChange={(e) => assign({ trust: e.target.value as Trust })}>
              {Object.entries(trusts).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
      <h3>关联运营角色</h3>
      <div className="panel">
        {ui.data.roles.map((r) => (
          <label className="choice" key={r.id}>
            <input
              type="checkbox"
              checked={s.roleIds.includes(r.id)}
              onChange={() => {
                const roleIds = toggle(s.roleIds, r.id)
                assign({
                  roleIds,
                  frequencyMinutes:
                    s.autoFrequency === false ? s.frequencyMinutes : suggest(roleIds, isSearch),
                })
              }}
            />
            <Avatar role={r} size={28} />
            {r.name}
          </label>
        ))}
      </div>
      <label className="row">
        <input
          type="checkbox"
          checked={s.autoFrequency !== false}
          onChange={(e) =>
            assign({ autoFrequency: e.target.checked, frequencyMinutes: suggest(s.roleIds, isSearch) })
          }
        />
        跟随关联角色的最快运营节奏
      </label>
      <div className="grid2">
        <Field label="检查间隔（分钟）">
          <input
            type="number"
            disabled={s.autoFrequency !== false}
            min="5"
            max="43200"
            required
            value={s.frequencyMinutes || ''}
            onChange={(e) => assign({ frequencyMinutes: +e.target.value })}
          />
        </Field>
        <Field label="权重（0–100）">
          <input
            type="number"
            min="0"
            max="100"
            required
            value={s.weight}
            onChange={(e) => assign({ weight: +e.target.value })}
          />
        </Field>
      </div>
      <label className="row">
        <input type="checkbox" checked={s.active} onChange={(e) => assign({ active: e.target.checked })} />
        启用定期检查
      </label>
      <div className="between">
        <div>
          {s.id && (
            <button
              type="button"
              className="btn danger"
              onClick={() => {
                if (confirm('移除这条监控？已收录的资料会保留。'))
                  ui.run('removeSource', { id: s.id }, '已移除信源')
                    .then(() => {
                      ui.dirty(false)
                      ui.close()
                    })
                    .catch(() => {})
              }}
            >
              <Trash2 size={15} />
              移除
            </button>
          )}
        </div>
        <button className="btn primary" disabled={!s.roleIds.length || ui.busy}>
          保存信源
        </button>
      </div>
    </form>
  )
}
export function UploadAsset({ ui }: { ui: UI }) {
  return (
    <label className="btn primary">
      <Upload size={16} />
      上传素材
      <input
        type="file"
        hidden
        accept="image/png,image/jpeg,image/webp,.ttf,.otf"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file)
            ui.upload(file)
              .then(() => ui.notice('素材已保存'))
              .catch(() => {})
          e.target.value = ''
        }}
      />
    </label>
  )
}
export function Assets({ ui }: { ui: UI }) {
  const [type, set] = useState('all'),
    [q, search] = useState(''),
    w = ui.data
  const a = w.assets.filter(
    (a) => a.name.toLowerCase().includes(q.toLowerCase()) && (type === 'all' || a.mime.startsWith(type)),
  )
  return (
    <div className="stack">
      <div className="between filters">
        <Tabs value={type} items={{ all: '全部素材', image: '图片与标志', font: '字体' }} change={set} />
        <Filter placeholder="搜索素材" value={q} onChange={search} />
      </div>
      <div className="assetGrid">
        {a.map((x) => (
          <a key={x.id} className="panel asset" href={'/api/asset?download=1&id=' + x.id} download>
            {x.mime.startsWith('image') ? (
              <img src={'/api/asset?id=' + x.id} alt={x.name} />
            ) : (
              <strong>Aa</strong>
            )}
            <div className="between">
              <span className="ellipsis">{x.name}</span>
              <Download size={15} />
            </div>
          </a>
        ))}
      </div>
      {!a.length && (
        <div className="panel">
          <Empty>暂无素材。上传标志、参考图或字体后，可在角色的视觉设置中使用。</Empty>
        </div>
      )}
      <h2>角色视觉模板</h2>
      <div className="roleGrid">
        {w.roles.map((r) => (
          <button
            key={r.id}
            className="panel padded stack assetTemplate"
            onClick={() => ui.open({ kind: 'role', role: r })}
          >
            <span className="row">
              <Avatar role={r} />
              <strong>{r.name}</strong>
            </span>
            <div className="palette">
              {[1, 0.75, 0.5, 0.3, 0.15].map((n) => (
                <span key={n} style={{ background: r.color, opacity: n }} />
              ))}
            </div>
            <small>
              {r.color} · {r.visual}
            </small>
          </button>
        ))}
      </div>
    </div>
  )
}
function Budget({ label, n, total }: { label: string; n: number; total: number }) {
  const percent = total > 0 ? Math.min((n * 100) / total, 100) : 100
  return (
    <div>
      <div className="between">
        <span>{label}</span>
        <span className={percent >= 80 ? 'warn' : 'muted'}>
          {money(n)} / {money(total)}
        </span>
      </div>
      <div className="progress">
        <i style={{ width: percent + '%', background: percent >= 80 ? 'var(--amber)' : undefined }} />
      </div>
    </div>
  )
}
export function Analytics({ ui }: { ui: UI }) {
  const w = ui.data,
    [id, select] = useState(w.roles[0]?.id),
    r = w.roles.find((r) => r.id === id)!,
    cost = w.costs[id] || { day: 0, month: 0, search: 0, image: 0, tokens: 0 }
  const drafts = w.drafts.filter((d) => d.roleId === id),
    accepted = drafts.filter((d) => d.approvedAt || d.publishedAt),
    reports = w.reports.filter((x) => x.roleId === id)
  const posts = drafts.filter((d) => d.publishedAt)
  return (
    <div className="stack">
      <div className="between filters">
        <RolePick id={id} data={w} onChange={select} all={false} />
        <button className="btn" onClick={() => ui.run('report', { id }, '复盘已生成').catch(() => {})}>
          生成本周复盘
        </button>
      </div>
      <div className="grid2">
        <div className="panel padded stack">
          <h3>内容表现</h3>
          <div className="statNums">
            {[
              ['生成稿件', drafts.length],
              ['采纳率', drafts.length ? Math.round((100 * accepted.length) / drafts.length) + '%' : '—'],
              ['已发布', posts.length],
            ].map(([name, n]) => (
              <div key={name}>
                <small>{name}</small>
                <strong>{n}</strong>
              </div>
            ))}
          </div>
          <p className="hint">采纳率按已通过审核或已发布的稿件占比计算。</p>
        </div>
        <div className="panel padded stack">
          <h3>预算使用估算</h3>
          <Budget label="今日" n={cost.day} total={r.dailyBudget} />
          <Budget label="本月" n={cost.month} total={r.monthlyBudget} />
          <div className="hint">
            今日搜索 {cost.search} 次，生成图片 {cost.image} 次，本月记录 {cost.tokens} 个模型 Token。
          </div>
        </div>
      </div>
      <div className="panel padded stack">
        <h3>信源贡献</h3>
        {w.sources
          .filter((s) => s.roleIds.includes(id))
          .map((s) => {
            const topics = w.topics.filter((t) => t.evidence.some((e) => e.sourceId === s.id)),
              count = topics.filter((t) => accepted.some((d) => d.topicIds.includes(t.id))).length
            return (
              <div key={s.id} className="between">
                <span>{s.name}</span>
                <span className="muted">
                  {topics.length} 个事件 · {topics.filter((t) => t.scores[id]?.status === 'priority').length}{' '}
                  个优先选题 · 采纳 {count} 个
                </span>
              </div>
            )
          })}
      </div>
      <div className="panel padded stack">
        <h3>运营复盘</h3>
        {reports.slice(0, 6).map((v) => (
          <div key={v.id} className="report">
            <small>{time(v.date)}</small>
            <p>{v.summary}</p>
            <p>{v.suggestion}</p>
            {ui.admin && (
              <button
                className="btn small"
                disabled={v.applied}
                onClick={() => ui.run('applyReport', { id: v.id }, '已加入角色写作风格').catch(() => {})}
              >
                {v.applied ? '已应用' : '采纳写作建议'}
              </button>
            )}
          </div>
        ))}
        {!reports.length && <p className="muted">运营满七天自动生成复盘，也可以随时手动生成。</p>}
      </div>
      <div className="panel padded stack">
        <h3>已发布内容</h3>
        {posts.map((d) => (
          <button key={d.id} className="between" onClick={() => ui.open({ kind: 'draft', id: d.id })}>
            <span>{d.title}</span>
            <span className="hint">
              {d.metrics?.impression_count || 0} 次展示 · {d.metrics?.like_count || 0} 赞 ·{' '}
              {d.metrics?.reply_count || 0} 条回复
            </span>
          </button>
        ))}
        {!posts.length && <p className="muted">尚无发布记录</p>}
      </div>
    </div>
  )
}
export function SettingsPage({ ui }: { ui: UI }) {
  const w = ui.data,
    [tab, set] = useState(ui.admin ? 'service' : 'team'),
    [s, save] = useState(w.settings)
  const services = [
    ['openai', 'OpenAI API Key'],
    ['tavily', 'Tavily API Key'],
    ['xClientId', 'X Client ID'],
    ['xClientSecret', 'X Client Secret'],
  ] as const
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    ui.run('settings', s, '设置已加密保存')
      .then(() => save({ ...s, openai: '', tavily: '', xClientId: '', xClientSecret: '' }))
      .catch(() => {})
  }
  const team = (e: FormEvent<HTMLFormElement>, pwd = false) => {
    e.preventDefault()
    const form = e.currentTarget
    ui.run('team', { ...Object.fromEntries(new FormData(form)), passwordOnly: pwd }, '已更新')
      .then(() => form.reset())
      .catch(() => {})
  }
  return (
    <div className="stack settingsPage">
      <Tabs
        items={
          ui.admin
            ? { service: 'API 与模型', platform: '平台授权', team: '账号与团队', system: '系统运行' }
            : { team: '我的账号' }
        }
        value={tab}
        change={set}
      />
      {tab === 'service' && (
        <form className="stack" onSubmit={submit}>
          <div className="panel padded stack">
            <h3>服务密钥</h3>
            <p className="hint">
              密钥加密保存在服务端，留空保留原值。未接入 OpenAI 时使用本地规则与排版模板。
            </p>
            <div className="grid2">
              {services.map(([k, label]) => (
                <Field
                  key={k}
                  label={
                    <span className="between">
                      {label}
                      {w.configured.includes(k) && (
                        <button
                          type="button"
                          className="link"
                          onClick={() => save({ ...s, [k]: s[k] === '__clear__' ? '' : '__clear__' })}
                        >
                          {s[k] === '__clear__' ? '撤销清除' : '清除'}
                        </button>
                      )}
                    </span>
                  }
                >
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={s[k] === '__clear__' ? '' : s[k] || ''}
                    placeholder={
                      s[k] === '__clear__'
                        ? '保存后清除'
                        : w.configured.includes(k)
                          ? '已配置 · 输入新值替换'
                          : '未配置'
                    }
                    onChange={(e) => save({ ...s, [k]: e.target.value })}
                  />
                </Field>
              ))}
            </div>
          </div>
          <div className="panel padded stack">
            <h3>模型选择</h3>
            <div className="grid3">
              {(['fastModel', 'model', 'imageModel'] as const).map((k, i) => (
                <Field key={k} label={['初筛与规划', '写作与复核', '原创配图'][i]}>
                  <input required value={s[k]} onChange={(e) => save({ ...s, [k]: e.target.value })} />
                </Field>
              ))}
            </div>
          </div>
          <div className="panel padded stack">
            <h3>全局费用上限（美元）</h3>
            <div className="grid2">
              {(['dailyBudget', 'monthlyBudget'] as const).map((k, i) => (
                <Field key={k} label={['每日', '每月'][i]}>
                  <input
                    type="number"
                    min="0"
                    step=".01"
                    value={s[k]}
                    onChange={(e) => save({ ...s, [k]: +e.target.value })}
                  />
                </Field>
              ))}
            </div>
            <p className="hint">
              按预估费用在请求前预留额度，含失败的尝试。达到 80% 时提醒，设为 0
              可暂停所有付费调用。实际扣款以提供商账单为准。
            </p>
          </div>
          <div>
            <button className="btn primary" disabled={ui.busy}>
              保存设置
            </button>
          </div>
        </form>
      )}
      {tab === 'platform' && (
        <div className="panel padded stack">
          <h3>X 账号授权</h3>
          <div>OAuth 2.0 回调地址</div>
          <code>{s.callback}</code>
          <p className="hint">
            请先配置 X Client ID。授权后可将审核通过的 X
            内容加入排期，自动发布需在角色设置中单独启用。Instagram 仅支持导出。
          </p>
          {w.roles.map((r) => (
            <div key={r.id} className="between">
              <div className="row">
                <Avatar role={r} size={32} />
                {r.name} {w.connections[r.id] && <small>@{w.connections[r.id]}</small>}
              </div>
              {w.connections[r.id] ? (
                <button
                  className="btn small danger"
                  onClick={() => {
                    if (confirm('确认解除授权并暂停该角色的排期？'))
                      ui.run('disconnect', { id: r.id }, '已解除绑定').catch(() => {})
                  }}
                >
                  <Unlink2 size={15} />
                  解除绑定
                </button>
              ) : (
                <button
                  className="btn small"
                  onClick={() =>
                    ui
                      .run<string>('connect', { id: r.id })
                      .then((url) => location.assign(url))
                      .catch(() => {})
                  }
                >
                  <Link2 size={15} />
                  绑定 X
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {tab === 'team' && (
        <>
          <div className="panel padded stack">
            <div className="between">
              <h3>
                {w.user.name} · {permission[w.user.access]}
              </h3>
              {!w.local && (
                <button className="btn small" onClick={() => ui.run('logout').catch(() => {})}>
                  <LogOut size={14} />
                  退出登录
                </button>
              )}
            </div>
            {w.local && (
              <p className="hint">
                当前仅在本机开放，初次使用自动进入管理员工作台。设置密码后，登录名为 admin。
              </p>
            )}
            {ui.admin && (
              <form className="stack" onSubmit={(e) => team(e, true)}>
                {!w.local && (
                  <Field label="原密码">
                    <input name="old" type="password" required />
                  </Field>
                )}
                <Field label="新密码（至少 10 位）">
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    minLength={10}
                    required
                  />
                </Field>
                <div>
                  <button className="btn">设置密码并重新登录</button>
                </div>
              </form>
            )}
          </div>
          {ui.admin && (
            <div className="panel padded stack">
              <h3>团队成员</h3>
              {w.team.map((m) => (
                <div key={m.id} className="between">
                  <span>
                    {m.name} · {permission[m.access]}
                  </span>
                  {m.id !== w.user.id && m.id !== 'admin' && (
                    <button
                      className="link"
                      onClick={() => {
                        if (confirm('确认移除该成员？')) ui.run('team', { remove: m.id }).catch(() => {})
                      }}
                    >
                      移除
                    </button>
                  )}
                </div>
              ))}
              <form className="stack" onSubmit={(e) => team(e)}>
                <div className="grid3">
                  <Field label="用户名">
                    <input required name="name" />
                  </Field>
                  <Field label="初始密码">
                    <input
                      type="password"
                      required
                      minLength={10}
                      autoComplete="new-password"
                      name="password"
                    />
                  </Field>
                  <Field label="权限">
                    <select name="access">
                      {['editor', 'reviewer', 'admin'].map((k) => (
                        <option key={k} value={k}>
                          {permission[k as keyof typeof permission]}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div>
                  <button className="btn" disabled={w.local}>
                    <UserPlus size={16} />
                    添加成员
                  </button>
                </div>
              </form>
            </div>
          )}
        </>
      )}
      {tab === 'system' && (
        <div className="panel padded stack">
          <h3>任务服务</h3>
          <p>后台心跳 · {time(w.worker)}</p>
          <p>发布状态 · {s.paused ? '已暂停' : '正常'}</p>
          <p>最近备份 · {time(w.logs.find((l) => l.kind === '备份')?.at)}</p>
          <div>
            <button className="btn" onClick={() => ui.open({ kind: 'logs' })}>
              查看操作与告警日志
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
