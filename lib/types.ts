// All timestamps are ISO 8601 UTC. All amounts are USD.
export type Trust = 'official' | 'media' | 'unknown'
export type Role = {
  id: string
  name: string
  avatar: string
  positioning: string
  audience: string
  goal: string
  prompt: string
  keywords: string[]
  exclude: string[]
  maxAgeHours: number
  minTrust: number
  weights: number[]
  language: string
  style: string
  length: number
  structure: string
  banned: string[]
  reference: string
  color: string
  font: string
  visual: string
  logo?: string
  referenceImage?: string
  active: boolean
  mode: 'create' | 'review' | 'auto'
  channels: Format[]
  rhythms: ('flash' | 'curated' | 'daily')[]
  timezone: string
  weekdays: number[]
  quietStart: string
  quietEnd: string
  times: string[]
  minInterval: number
  dailyLimit: number
  dailyBudget: number
  monthlyBudget: number
  searchLimit: number
  imageLimit: number
  imagePolicy?: 'template' | 'cover' | 'all'
  searchDepth: number
  memory: string[]
  automatedLabel: boolean
  createdAt: string
}
export type Source = {
  id: string
  name: string
  url: string
  type: 'rss' | 'site' | 'search'
  roleIds: string[]
  selector?: string
  path?: string
  trust: Trust
  weight: number
  lastHash?: string
  autoFrequency?: boolean
  frequencyMinutes: number
  query?: string
  lastCheck?: string
  active: boolean
  error?: string
  recommendations?: string[]
  count?: number
}
export type Raw = {
  url: string
  title: string
  text: string
  publishedAt?: string
  sourceId?: string
  trust: Trust
  weight: number
  assessments?: Record<string, { key: string; fit: number; reason: string }>
  author?: string
  origin?: string
  fetchedAt: string
  [key: string]: unknown
}
export type Fact = { text: string; urls: string[] }
export type Score = {
  value: number
  parts: number[]
  reasons: string[]
  matches: string[]
  status: 'priority' | 'candidate' | 'archive' | 'excluded'
  similar: string[]
}
export type Topic = {
  id: string
  title: string
  summary: string
  evidence: Raw[]
  facts: Fact[]
  conflicts: string[]
  scores: Record<string, Score>
  createdAt: string
  updatedAt: string
  verification: 'verified' | 'secondary' | 'conflict' | 'unverified'
}
export type Format = 'short' | 'thread' | 'image' | 'instagram' | 'carousel' | 'markdown'
export type Slide = { title: string; text: string; image?: string; alt: string }
export type Content = {
  citations?: Fact[]
  title: string
  body: string
  tags: string[]
  slides: Slide[]
  checks: string[]
  angle: string
}
export type Draft = Content & {
  id: string
  roleId: string
  topicIds: string[]
  format: Format
  status:
    | 'draft'
    | 'review'
    | 'rejected'
    | 'approved'
    | 'scheduled'
    | 'sending'
    | 'published'
    | 'uncertain'
    | 'failed'
    | 'paused'
  createdAt: string
  updatedAt: string
  scheduledAt?: string
  approvedAt?: string
  attemptedAt?: string
  approvedRevision?: number
  publishedAt?: string
  error?: string
  postIds?: string[]
  metrics?: Record<string, number>
  revision: number
  auto?: boolean
  xUserId?: string
  digest?: boolean
  generator?: string
  roleSnapshot?: Role
}
export type Asset = {
  id: string
  name: string
  mime: string
  size: number
  roleId?: string
  createdAt: string
}
export type Settings = {
  paused: boolean
  dailyBudget: number
  monthlyBudget: number
  model: string
  fastModel: string
  imageModel: string
  baseURL?: string
  openai?: string
  tavily?: string
  xClientId?: string
  xClientSecret?: string
  callback: string
}
export type Services = {
  settings: Settings
  usage?: (model: string, input: number, output: number) => Promise<void>
  charge: (
    kind: 'search' | 'image' | 'text' | 'publish' | 'read',
    cost: number,
    detail?: string,
  ) => Promise<void>
  saveAsset: (bytes: Buffer, mime: string, name: string) => Promise<string>
  readAsset: (id: string) => Promise<Buffer>
}
export type State = {
  roles: Role[]
  topics: Topic[]
  sources: Source[]
  drafts: Draft[]
  assets: Asset[]
  settings: Settings
}
