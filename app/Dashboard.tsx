import { useState } from 'react'
import {
  ChevronRight,
  Pause,
  Play,
  MoreHorizontal,
  Copy,
  Download,
  Settings2,
  CirclePlay,
  Sparkles,
  TrendingUp,
  Activity as ActivityIcon,
  Radar,
  Send,
  BookOpenCheck,
} from 'lucide-react'
import type { Role } from '../lib/types'
import { newRole, modes, rhythms, scoreFor, rankTopics, dateKey } from '../lib/shared'
import type { UI } from './ui'
import { MetricArt, Ribbon } from './art'
import { Active, Avatar, RowTitle, TopicLine, Activity, Empty, Field, Filter } from './common'
const today = (s: string, tz = Intl.DateTimeFormat().resolvedOptions().timeZone) =>
  dateKey(s, tz) === dateKey(new Date(), tz)
export function RoleCards({ ui, limit }: { ui: UI; limit?: number }) {
  const { data } = ui,
    [menu, setMenu] = useState(''),
    [q, setQ] = useState('')
  const roles = data.roles.filter((r) => (r.name + r.positioning).toLowerCase().includes(q.toLowerCase()))
  const exportRole = (r: Role) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            { ...r, id: '', createdAt: '', memory: [], mode: 'review', automatedLabel: false },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      ),
    )
    a.download = r.name + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  return (
    <>
      {!limit && (
        <div className="between filters">
          <Filter value={q} placeholder="搜索名称或定位" onChange={setQ} />
          <span className="muted">{roles.length} 个角色</span>
        </div>
      )}
      {menu && <button className="menuCover" aria-label="关闭操作" onClick={() => setMenu('')} />}
      <div className="roleGrid">
        {roles.slice(0, limit).map((r) => {
          const drafts = data.drafts.filter((d) => d.roleId === r.id),
            count = drafts.filter((d) => today(d.createdAt, r.timezone)).length
          const review = drafts.filter((d) => d.status === 'review').length,
            sources = data.sources.filter((s) => s.roleIds.includes(r.id) && s.active).length
          const edit = () => {
            setMenu('')
            ui.open({ kind: 'role', role: r })
          }
          return (
            <article className={'panel roleCard ' + (menu === r.id ? 'above' : '')} key={r.id}>
              <Ribbon role={r} />
              <div className="between roleHead">
                <button className="row grow openRole" onClick={edit}>
                  <Avatar role={r} size={44} />
                  <span className="grow">
                    <strong>{r.name}</strong>
                    <small>{r.positioning || r.audience}</small>
                  </span>
                </button>
                <button aria-label={r.name + ' 操作'} className="icon tiny" onClick={() => setMenu(r.id)}>
                  <MoreHorizontal size={18} />
                </button>
              </div>
              {menu === r.id && (
                <div className="menu">
                  <button onClick={edit}>
                    <Settings2 />
                    角色设置
                  </button>
                  {ui.admin && (
                    <button
                      onClick={() => {
                        setMenu('')
                        ui.run('runRole', { id: r.id }, '检查完成，符合规则的稿件已进入工作室').catch(
                          () => {},
                        )
                      }}
                    >
                      <CirclePlay />
                      立即运行
                    </button>
                  )}
                  {ui.admin && (
                    <>
                      <button
                        onClick={() => {
                          setMenu('')
                          ui.run(
                            'roleActive',
                            { id: r.id, active: !r.active },
                            r.active ? '已暂停' : '已恢复',
                          ).catch(() => {})
                        }}
                      >
                        {r.active ? <Pause /> : <Play />}
                        {r.active ? '暂停角色' : '恢复角色'}
                      </button>
                      <button
                        onClick={() => {
                          setMenu('')
                          ui.open({
                            kind: 'role',
                            role: {
                              ...r,
                              id: '',
                              name: r.name + ' 副本',
                              mode: 'review',
                              memory: [],
                              automatedLabel: false,
                            },
                          })
                        }}
                      >
                        <Copy />
                        复制角色
                      </button>
                      <button
                        onClick={() => {
                          setMenu('')
                          exportRole(r)
                        }}
                      >
                        <Download />
                        导出配置
                      </button>
                    </>
                  )}
                </div>
              )}
              <div className="roleMeta">
                <Active active={r.active} />
                <em />
                {modes[r.mode]}
                <em />
                {r.channels.some((c) => ['short', 'image', 'thread'].includes(c)) && (
                  <span className="channel">𝕏</span>
                )}
                {r.channels.some((c) => ['carousel', 'instagram'].includes(c)) && (
                  <span className="channel ig">IG</span>
                )}
                {r.channels.includes('markdown') && <span className="channel">MD</span>}
              </div>
              <div className="roleNumbers">
                {[
                  [sources, '监控信源'],
                  [count, '今日生成'],
                  [review, '待审核'],
                ].map(([n, label], i) => (
                  <button key={label} onClick={() => ui.go((['sources', 'studio', 'review'] as const)[i])}>
                    <small>{label}</small>
                    <strong className={i === 2 && n ? 'amberText' : ''}>{n}</strong>
                  </button>
                ))}
              </div>
              {!limit && (
                <div className="between roleFoot">
                  <span>
                    {r.rhythms.map((x) => rhythms[x]).join(' · ')} · 每日上限 {r.dailyLimit}
                  </span>
                  <button className="link" onClick={edit}>
                    查看规则 <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </article>
          )
        })}
      </div>
      {!roles.length && <Empty>没有匹配的运营角色</Empty>}
    </>
  )
}
export function Overview({ ui }: { ui: UI }) {
  const { data: w } = ui
  const ranked = rankTopics(w.topics).filter((t) => ['priority', 'candidate'].includes(scoreFor(t).status))
  const metrics = [
    { label: '今日发现', n: w.topics.filter((t) => today(t.createdAt)).length, page: 'intel', Icon: Radar },
    { label: '有效选题', n: ranked.length, page: 'intel', Icon: Sparkles },
    {
      label: '待审核',
      n: w.drafts.filter((d) => d.status === 'review').length,
      page: 'review',
      Icon: BookOpenCheck,
    },
    {
      label: '今日发布',
      n: w.drafts.filter((d) => d.publishedAt && today(d.publishedAt)).length,
      page: 'calendar',
      Icon: Send,
    },
  ] as const
  return (
    <div className="dashboard">
      <div className="metrics">
        {metrics.map(({ label, n, page, Icon }, i) => (
          <button className={'panel metric metric' + i} key={label} onClick={() => ui.go(page)}>
            <span>
              <Icon size={16} />
              {label}
            </span>
            <strong>{n.toLocaleString()}</strong>
            <MetricArt index={i} />
          </button>
        ))}
      </div>
      <section className="roleSection">
        <RowTitle title="运营角色" extra={<span className="count">{w.roles.length}</span>}>
          <button className="link secondary" onClick={() => ui.go('roles')}>
            管理角色 <ChevronRight size={15} />
          </button>
        </RowTitle>
        <RoleCards ui={ui} limit={3} />
      </section>
      <div className="overviewGrid">
        <section className="panel">
          <RowTitle
            title={
              <>
                <TrendingUp className="accent" size={19} />
                高分选题
              </>
            }
          >
            <button className="link secondary" onClick={() => ui.go('intel')}>
              全部情报 <ChevronRight size={14} />
            </button>
          </RowTitle>
          {ranked.slice(0, 6).map((t) => (
            <TopicLine key={t.id} t={t} ui={ui} />
          ))}
          {!ranked.length && <Empty>暂无符合条件的选题</Empty>}
        </section>
        <section className="panel">
          <RowTitle
            title={
              <>
                <ActivityIcon size={18} className="accent" />
                运行动态
              </>
            }
          >
            <button className="link secondary" onClick={() => ui.open({ kind: 'logs' })}>
              查看全部 <ChevronRight size={14} />
            </button>
          </RowTitle>
          <Activity data={w} ui={ui} limit={6} />
        </section>
      </div>
    </div>
  )
}
export function ImportRole({ ui }: { ui: UI }) {
  return (
    <div className="stack">
      <p>选择从 Orbit 导出的 JSON 配置。导入后可以修改规则，再保存为新的角色。发布权限需要重新设置。</p>
      <Field label="角色配置文件">
        <input
          type="file"
          accept=".json"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            if (!file) return
            try {
              const { roleSchema } = await import('../lib/validation')
              const role = roleSchema.parse({
                ...newRole(),
                ...JSON.parse(await file.text()),
                id: '',
                mode: 'review',
                automatedLabel: false,
                active: false,
                memory: [],
              })
              ui.open({ kind: 'role', role })
            } catch {
              ui.notice('配置格式不正确，请选择 Orbit 导出的 JSON 文件')
            }
          }}
        />
      </Field>
    </div>
  )
}
