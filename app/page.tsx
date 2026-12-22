'use client'
import { useState, useEffect, useRef, useCallback, type FormEvent } from 'react'
import {
  LayoutDashboard,
  UsersRound,
  Radio,
  Rss,
  SquarePen,
  ListChecks,
  CalendarDays,
  Images,
  ChartNoAxesCombined,
  Settings,
  ChevronRight,
  PanelLeft,
  Pause,
  Play,
  Moon,
  Sun,
  Bell,
  Search,
  Menu,
  X,
  Wallet,
  FileInput,
  CloudUpload,
  CircleAlert,
  ChevronLeft,
} from 'lucide-react'
import { permission, type Board } from '../lib/shared'
import type { Page, Pane, UI } from './ui'
import { Activity, Avatar, Btn, Empty, Field, TopicLine, Loading, money, Active } from './common'
import { Overview, RoleCards, ImportRole } from './Dashboard'
import { Calendar, Create, ContentList } from './Content'
import { Editor } from './Editor'
import { Intel, TopicDetail, Manual } from './Intel'
import { RoleForm } from './RoleForm'
import { SettingsPage, Sources, SourceForm, Assets, UploadAsset, Analytics } from './Admin'
const titles = {
  overview: '总览',
  roles: '运营角色',
  intel: '情报中心',
  sources: '信源管理',
  studio: '创作工作室',
  review: '审核中心',
  calendar: '内容日历',
  assets: '品牌素材库',
  analytics: '数据分析',
  settings: '系统设置',
}
const icons = {
  overview: LayoutDashboard,
  roles: UsersRound,
  intel: Radio,
  sources: Rss,
  studio: SquarePen,
  review: ListChecks,
  calendar: CalendarDays,
  assets: Images,
  analytics: ChartNoAxesCombined,
  settings: Settings,
}
const paneTitles = {
  role: '创建运营角色',
  source: '添加信源',
  manual: '添加素材',
  search: '全局搜索',
  logs: '运行动态',
  topic: '选题详情',
  draft: '稿件详情',
  create: '新建创作',
  import: '导入角色配置',
}
const pages = Object.keys(titles) as Page[]
const currentPage = () => pages.find((x) => location.hash.slice(1) === x) || 'overview'
async function request(action: string, body?: object) {
  const form = body instanceof FormData
  const result = await fetch('/api/' + action, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Orbit': '1', ...(form ? {} : { 'Content-Type': 'application/json' }) },
    body: form ? body : JSON.stringify(body),
    cache: 'no-store',
  })
  if (result.status === 401 && action === 'board') return null
  const data = await result.json().catch(() => ({ error: '服务暂时不可用' }))
  if (!result.ok) throw Error(data.error || '操作失败')
  return data
}
function Logo() {
  return (
    <span className="logo">
      <img alt="" src="/orbit.svg" />
      Orbit
    </span>
  )
}
function Login({ onLogin }: { onLogin: () => void }) {
  const [error, set] = useState(''),
    [busy, wait] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    wait(true)
    try {
      await request('login', Object.fromEntries(new FormData(e.currentTarget)))
      onLogin()
    } catch (err) {
      set((err as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <main className="intro">
      <form className="panel stack" onSubmit={submit}>
        <Logo />
        <h2>登录运营工作台</h2>
        <Field label="用户名">
          <input name="name" required autoComplete="username" />
        </Field>
        <Field label="密码">
          <input type="password" required name="password" autoComplete="current-password" />
        </Field>
        {error && <p className="warn">{error}</p>}
        <button className="btn primary" disabled={busy}>
          {busy ? <Loading /> : '登录'}
        </button>
      </form>
    </main>
  )
}
function Find({ ui }: { ui: UI }) {
  const [q, set] = useState(''),
    w = ui.data
  const match = (s: string) => s.toLowerCase().includes(q.toLowerCase().trim())
  const roles = w.roles.filter((r) => match(r.name + r.positioning)),
    drafts = w.drafts.filter((d) => match(d.title + d.body)).slice(0, 10),
    topics = w.topics.filter((t) => match(t.title + t.summary)).slice(0, 15)
  return (
    <div className="stack">
      <label className="filter">
        <Search size={16} />
        <input autoFocus placeholder="搜索角色、情报或稿件" value={q} onChange={(e) => set(e.target.value)} />
      </label>
      {roles.length > 0 && (
        <>
          <h3>角色</h3>
          {roles.map((r) => (
            <button className="row" key={r.id} onClick={() => ui.open({ kind: 'role', role: r })}>
              <Avatar role={r} size={28} />
              {r.name}
            </button>
          ))}
        </>
      )}
      {drafts.length > 0 && (
        <>
          <h3>稿件</h3>
          {drafts.map((d) => (
            <button key={d.id} className="row findRow" onClick={() => ui.open({ kind: 'draft', id: d.id })}>
              <SquarePen size={16} />
              {d.title}
            </button>
          ))}
        </>
      )}
      {topics.length > 0 && (
        <>
          <h3>情报</h3>
          <div className="panel">
            {topics.map((t) => (
              <TopicLine key={t.id} t={t} ui={ui} />
            ))}
          </div>
        </>
      )}
      {!roles.length && !drafts.length && !topics.length && <Empty>没有匹配结果</Empty>}
    </div>
  )
}
function SideContent({ ui, pane: p }: { ui: UI; pane: Pane }) {
  switch (p.kind) {
    case 'logs':
      return <Activity data={ui.data} ui={ui} />
    case 'search':
      return <Find ui={ui} />
    case 'topic':
      return <TopicDetail ui={ui} id={p.id!} roleId={p.roleId} />
    case 'manual':
      return <Manual ui={ui} />
    case 'source':
      return <SourceForm ui={ui} source={p.source} />
    case 'role':
      return <RoleForm ui={ui} role={p.role} />
    case 'import':
      return <ImportRole ui={ui} />
    case 'draft':
      return <Editor ui={ui} id={p.id!} />
    case 'create':
      return <Create ui={ui} pane={p} />
  }
}
function Body({ ui, page }: { ui: UI; page: Page }) {
  switch (page) {
    case 'overview':
      return <Overview ui={ui} />
    case 'roles':
      return <RoleCards ui={ui} />
    case 'intel':
      return <Intel ui={ui} />
    case 'sources':
      return <Sources ui={ui} />
    case 'studio':
      return <ContentList ui={ui} />
    case 'review':
      return <ContentList ui={ui} review />
    case 'calendar':
      return <Calendar ui={ui} />
    case 'assets':
      return <Assets ui={ui} />
    case 'analytics':
      return <Analytics ui={ui} />
    case 'settings':
      return <SettingsPage ui={ui} />
  }
}
function Actions({ page, ui }: { page: Page; ui: UI }) {
  return (
    <div className="row pageActions">
      {page === 'roles' && ui.admin && (
        <button className="btn" onClick={() => ui.open({ kind: 'import' })}>
          <FileInput size={16} />
          导入配置
        </button>
      )}
      {(page === 'overview' || page === 'intel' || page === 'studio') && ui.canEdit && (
        <button
          className={'btn ' + (page === 'intel' ? 'primary' : '')}
          onClick={() => ui.open({ kind: 'manual' })}
        >
          <CloudUpload size={17} />
          添加素材
        </button>
      )}
      {(page === 'overview' || page === 'roles') && ui.admin && (
        <Btn primary onClick={() => ui.open({ kind: 'role' })}>
          创建角色
        </Btn>
      )}
      {page === 'sources' && ui.admin && (
        <Btn primary onClick={() => ui.open({ kind: 'source' })}>
          添加信源
        </Btn>
      )}
      {page === 'studio' && ui.canEdit && (
        <Btn primary onClick={() => ui.open({ kind: 'create' })}>
          新建创作
        </Btn>
      )}
      {page === 'assets' && ui.canEdit && <UploadAsset ui={ui} />}
    </div>
  )
}
function Panel({ ui, pane, back }: { ui: UI; pane: Pane; back?: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const title =
    pane.kind === 'role' && pane.role?.id
      ? '角色设置'
      : pane.kind === 'source' && pane.source?.id
        ? '编辑信源'
        : paneTitles[pane.kind]
  return (
    <dialog
      ref={ref}
      className="drawer"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        ui.close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && e.clientX < e.currentTarget.getBoundingClientRect().left)
          ui.close()
      }}
    >
      <div className="drawerHead between">
        <h2>
          {back && (
            <button className="icon" aria-label="返回" onClick={back}>
              <ChevronLeft size={19} />
            </button>
          )}
          {title}
        </h2>
        <div className="row">
          {ui.busy && <Loading />}
          <button aria-label="关闭" className="icon" onClick={ui.close}>
            <X size={19} />
          </button>
        </div>
      </div>
      <div className="drawerBody">
        <SideContent pane={pane} ui={ui} />
      </div>
    </dialog>
  )
}
export default function Home() {
  const [data, set] = useState<Board | null>(),
    [err, fail] = useState(''),
    [page, show] = useState<Page>('overview'),
    [dark, theme] = useState(false),
    [mobile, nav] = useState(false),
    [compact, shrink] = useState(false)
  const [panes, push] = useState<Pane[]>([]),
    [busy, wait] = useState(0),
    [toast, say] = useState('')
  const dirty = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    index = useRef(0),
    pane = panes.at(-1)
  const notice = useCallback((s: string) => {
    clearTimeout(timer.current)
    say(s)
    timer.current = setTimeout(() => say(''), 3800)
  }, [])
  const reload = useCallback(async () => {
    const stamp = ++index.current
    try {
      const next = await request('board')
      if (stamp === index.current) {
        set(next)
        fail('')
      }
    } catch (e) {
      fail((e as Error).message)
    }
  }, [])
  const canLeave = useCallback(() => {
    if (dirty.current && !confirm('尚未保存修改，确定离开？')) return false
    dirty.current = false
    return true
  }, [])
  const open = useCallback(
    (p: Pane) => {
      if (canLeave()) {
        push((old) => [...old, p])
        nav(false)
      }
    },
    [canLeave],
  )
  const close = useCallback(() => {
    if (canLeave()) push([])
  }, [canLeave])
  const go = useCallback(
    (p: Page) => {
      if (!canLeave()) return
      push([])
      nav(false)
      show(p)
      location.hash = p
      window.scrollTo(0, 0)
    },
    [canLeave],
  )
  useEffect(() => {
    reload()
    show(currentPage())
    theme(localStorage.getItem('orbit-theme') === 'dark')
    const change = () => {
      if (!dirty.current) {
        show(currentPage())
        nav(false)
        push([])
      }
    }
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        open({ kind: 'search' })
      }
      if (e.key === 'Escape') nav(false)
    }
    const unload = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault()
    }
    window.addEventListener('keydown', key)
    window.addEventListener('hashchange', change)
    window.addEventListener('beforeunload', unload)
    const interval = setInterval(() => {
      if (!document.hidden) reload()
    }, 25000)
    return () => {
      clearInterval(interval)
      window.removeEventListener('keydown', key)
      window.removeEventListener('hashchange', change)
      window.removeEventListener('beforeunload', unload)
    }
  }, [reload, open])
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    document.body.style.overflow = pane || mobile ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [pane, mobile])
  useEffect(() => {
    if (!toast) return
    const node = document.querySelector('.drawer[open]') || document.body,
      div = document.createElement('div')
    div.className = 'toast'
    div.role = 'status'
    div.innerText = toast
    node.appendChild(div)
    return () => div.remove()
  }, [toast, pane])
  if (data === undefined)
    return (
      <main className="intro">
        <Logo />
        {err ? (
          <button className="btn" onClick={reload}>
            {err} · 重新连接
          </button>
        ) : (
          <Loading />
        )}
      </main>
    )
  if (!data) return <Login onLogin={reload} />
  const run: UI['run'] = async (action, body = {}, success) => {
    wait((n) => n + 1)
    try {
      const value = await request(action, body)
      if (!['versions', 'trial', 'compile', 'connect'].includes(action)) await reload()
      if (success) notice(success)
      return value
    } catch (e) {
      notice((e as Error).message)
      await reload()
      throw e
    } finally {
      wait((n) => n - 1)
    }
  }
  const admin = data.user.access === 'admin',
    ui: UI = {
      data,
      notice,
      run,
      busy: !!busy,
      admin,
      canEdit: admin || data.user.access === 'editor',
      canReview: admin || data.user.access === 'reviewer',
      dirty: (v) => {
        dirty.current = v
      },
      open,
      close,
      go,
      upload: async (file, id) => {
        const form = new FormData()
        form.append('file', file)
        if (id) form.append('roleId', id)
        return run('upload', form)
      },
    }
  const pending = data.drafts.filter((d) => d.status === 'review').length,
    paused = data.settings.paused
  const navButton = (key: Page) => {
    const Icon = icons[key]
    return (
      <button
        key={key}
        title={titles[key]}
        className={'navItem ' + (page === key ? 'active' : '')}
        onClick={() => go(key)}
      >
        <Icon size={18} />
        <span>{titles[key]}</span>
        {key === 'review' && pending > 0 && <b>{pending}</b>}
      </button>
    )
  }
  const used = data.costs.all.month,
    ratio = data.settings.monthlyBudget ? Math.min(1, used / data.settings.monthlyBudget) : 1
  const offline = !data.worker || Date.now() - Date.parse(data.worker) > 100000
  return (
    <div className={'shell ' + (mobile ? 'mobileNav ' : '') + (compact ? 'compact' : '')}>
      {mobile && <button className="navShade" onClick={() => nav(false)} aria-label="关闭导航" />}
      <aside>
        <div className="brandRow">
          <button onClick={() => go('overview')}>
            <Logo />
          </button>
          <button
            aria-label="折叠导航"
            className="icon muted"
            onClick={() => {
              shrink(!compact)
              nav(false)
            }}
          >
            <PanelLeft size={17} />
          </button>
        </div>
        <nav>
          {navButton('overview')}
          {navButton('roles')}
          <div className="groupName">内容运营</div>
          {pages.slice(2, 7).map(navButton)}
          <div className="groupName">资源与数据</div>
          {pages.slice(7, 9).map(navButton)}
        </nav>
        <div className="asideFoot">
          <button className="budget" onClick={() => go('analytics')}>
            <span className="between">
              <span>
                <Wallet size={15} />
                本月预算
              </span>
              <span className={ratio >= 0.8 ? 'warn' : ''}>{Math.round(ratio * 100)}%</span>
            </span>
            <div className="progress">
              <i style={{ width: ratio * 100 + '%' }} />
            </div>
            <small>
              <b>{money(used)}</b> / {money(data.settings.monthlyBudget)}
            </small>
          </button>
          {navButton('settings')}
          <button className="profile" onClick={() => go('settings')}>
            <span>{data.user.name[0].toUpperCase()}</span>
            <div className="grow">
              <strong>{data.user.name}</strong>
              <small>{permission[data.user.access]}</small>
            </div>
            <ChevronRight size={15} />
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topBar">
          <div className="row bread">
            <button className="icon mobileToggle" aria-label="展开导航" onClick={() => nav(true)}>
              <Menu size={20} />
            </button>
            <span>工作台</span>
            <ChevronRight size={14} />
            <b>{titles[page]}</b>
          </div>
          <div className="row tools">
            <button className="searchBtn" onClick={() => open({ kind: 'search' })} aria-label="搜索">
              <Search size={16} />
              <span>搜索</span>
              <kbd>⌘ K</kbd>
            </button>
            <button
              className="icon"
              title="切换主题"
              aria-label="切换主题"
              onClick={() => {
                theme(!dark)
                localStorage.setItem('orbit-theme', dark ? 'light' : 'dark')
              }}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button className="icon notify" title="运行动态" onClick={() => open({ kind: 'logs' })}>
              <Bell size={18} />
              {data.logs.slice(0, 6).some((l) => ['异常', '提醒'].includes(l.kind)) && <i />}
            </button>
            {ui.canReview && (
              <>
                <em />
                <button
                  className={'btn small pause ' + (paused ? 'danger' : '')}
                  disabled={!!busy}
                  onClick={() => {
                    if (paused && !confirm('恢复后将继续执行到期任务，确定恢复发布？')) return
                    run('pause', { paused: !paused }, paused ? '已恢复发布' : '已暂停全部发布').catch(
                      () => {},
                    )
                  }}
                >
                  {paused ? <Play size={14} /> : <Pause size={14} />}
                  {paused ? '恢复发布' : '暂停发布'}
                </button>
              </>
            )}
          </div>
        </header>
        <main className="main">
          {(err || paused || offline || ratio >= 0.8) && (
            <div className="alert">
              <CircleAlert size={16} />
              {err ||
                (offline
                  ? '后台任务服务暂时离线'
                  : paused
                    ? '全局发布已暂停，仍可继续采集、创作与审核。'
                    : '本月预算已使用 80% 以上。')}
            </div>
          )}
          <div className="between pageTop">
            <div>
              <h1>{page === 'overview' ? '运营总览' : titles[page]}</h1>
              {page === 'overview' && (
                <div className="subline">
                  {new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}
                  <em />
                  <Active
                    active={!offline}
                    label={offline ? '后台离线' : data.roles.filter((r) => r.active).length + ' 个角色运行中'}
                  />
                </div>
              )}
            </div>
            <Actions ui={ui} page={page} />
          </div>
          <Body key={page} ui={ui} page={page} />
        </main>
      </div>
      {pane && (
        <Panel
          ui={ui}
          pane={pane}
          key={panes.length}
          back={
            panes.length > 1
              ? () => {
                  if (canLeave()) push((old) => old.slice(0, -1))
                }
              : undefined
          }
        />
      )}
    </div>
  )
}
