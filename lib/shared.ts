import type { Role, Source, Draft, State, Format, Topic, Settings } from './types'
export const formats: Record<Format, string> = {
  short: 'X 短帖',
  thread: 'X 串帖',
  image: 'X 图文',
  instagram: 'IG 单图',
  carousel: 'IG 轮播图',
  markdown: '通用文章',
}
export const statuses: Record<Draft['status'], string> = {
  draft: '草稿',
  review: '待审核',
  rejected: '已退回',
  approved: '已通过',
  scheduled: '已排期',
  sending: '发送中',
  published: '已发布',
  uncertain: '待核对',
  paused: '已暂停',
  failed: '发送失败',
}
export const verify = {
  verified: '已核实',
  secondary: '二手报道',
  conflict: '证据冲突',
  unverified: '待核实',
}
export const labels = { priority: '优先创作', candidate: '候选', archive: '归档', excluded: '已排除' }
export const dims = ['相关性', '可信度', '时效性', '新颖度', '实用价值', '可创作性']
export const permission = { admin: '管理员', editor: '编辑', reviewer: '审核员' }
export type Member = { id: string; name: string; access: keyof typeof permission }
export type Action = {
  id: string
  at: string
  actor: string
  kind: string
  message: string
  roleId?: string
  entityId?: string
}
export type Cost = { day: number; month: number; search: number; image: number; tokens: number }
export type Board = State & {
  user: Member
  team: Member[]
  local: boolean
  connections: Record<string, string>
  configured: string[]
  costs: Record<string, Cost>
  logs: Action[]
  worker?: string
  reports: Report[]
}
export type Report = {
  id: string
  roleId: string
  date: string
  summary: string
  suggestion: string
  applied?: boolean
}
export const modes = { create: '仅生成内容', review: '人工审核', auto: '自动发布' }
export const rhythms = { flash: '快讯型', curated: '精选型', daily: '日报型' }
export const presets = { flash: [15, 60, 10], curated: [60, 360, 3], daily: [1440, 1440, 1] }
export function newRole(): Role {
  return {
    id: '',
    name: '',
    avatar: 'orbit',
    positioning: '',
    audience: '中文读者',
    goal: '分享值得关注的变化与可执行的建议',
    prompt: '',
    keywords: [],
    exclude: [],
    maxAgeHours: 168,
    minTrust: 40,
    weights: [30, 20, 15, 15, 15, 5],
    language: '中文',
    style: '简洁、克制，用具体事实解释影响',
    length: 500,
    structure: '发生了什么、为什么重要、如何利用',
    banned: ['颠覆性', '重磅来袭'],
    reference: '',
    color: '#6256dc',
    font: '',
    visual: '极简几何，现代平面设计',
    active: true,
    mode: 'review',
    channels: ['short'],
    rhythms: ['curated'],
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
    weekdays: [1, 2, 3, 4, 5, 6, 0],
    quietStart: '23:00',
    quietEnd: '07:00',
    times: [],
    minInterval: 60,
    dailyLimit: 3,
    dailyBudget: 1,
    monthlyBudget: 25,
    searchLimit: 12,
    imageLimit: 3,
    searchDepth: 2,
    memory: [],
    automatedLabel: false,
    createdAt: '',
  }
}
export function newSource(): Source {
  return {
    id: '',
    name: '',
    url: '',
    type: 'site',
    roleIds: [],
    trust: 'unknown',
    autoFrequency: true,
    weight: 80,
    frequencyMinutes: 60,
    active: true,
  }
}
export const defaultSettings: Settings = {
  paused: false,
  dailyBudget: 10,
  monthlyBudget: 100,
  model: 'gpt-6.1-terra',
  fastModel: 'gpt-6-luna',
  imageModel: 'gpt-image-2.6-flare',
  callback: '',
}
export function scoreFor(t: Topic, roleId = '') {
  return roleId ? t.scores[roleId] : Object.values(t.scores).sort((a, b) => b.value - a.value)[0]
}
export function rankTopics(topics: Topic[], id = '') {
  return topics
    .filter((t) => scoreFor(t, id))
    .sort((a, b) => scoreFor(b, id).value - scoreFor(a, id).value || b.updatedAt.localeCompare(a.updatedAt))
}
export const isX = (f: Format) => ['short', 'thread', 'image'].includes(f)
export const locked = (d: Draft) =>
  ['published', 'sending', 'uncertain'].includes(d.status) || !!d.postIds?.length
export const dateKey = (date: Date | string, zone: string) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(date))
