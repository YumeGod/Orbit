import { z } from 'zod'
const short = z.string().max(240),
  long = z.string().max(12000),
  list = z.array(short).max(120),
  amount = z.number().min(0).max(100000),
  minute = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  int = (min: number, max: number) => z.number().int().min(min).max(max)
export const format = z.enum(['short', 'thread', 'image', 'instagram', 'carousel', 'markdown'])
export const roleSchema = z.object({
  id: short,
  name: short.trim().min(1).max(60),
  avatar: short,
  positioning: long,
  audience: long,
  goal: long,
  prompt: long,
  keywords: list,
  exclude: list,
  maxAgeHours: int(1, 87600),
  minTrust: int(0, 100),
  weights: z
    .array(int(0, 100))
    .length(6)
    .refine((a) => a.reduce((x, y) => x + y, 0) === 100, '评分权重之和应为 100'),
  language: short,
  style: long,
  length: int(20, 10000),
  structure: long,
  banned: list,
  reference: long,
  color: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  font: short,
  visual: long,
  logo: short.optional(),
  referenceImage: short.optional(),
  active: z.boolean(),
  mode: z.enum(['create', 'review', 'auto']),
  channels: z.array(format).min(1).max(6),
  rhythms: z
    .array(z.enum(['flash', 'curated', 'daily']))
    .min(1)
    .max(3),
  timezone: short.refine((v) => {
    try {
      Intl.DateTimeFormat('en', { timeZone: v })
      return !!v
    } catch {
      return false
    }
  }, '请填写有效时区'),
  weekdays: z.array(int(0, 6)).min(1).max(7),
  quietStart: minute,
  quietEnd: minute,
  times: z.array(minute).max(48),
  minInterval: int(0, 1440),
  dailyLimit: int(1, 100),
  dailyBudget: amount,
  monthlyBudget: amount,
  searchLimit: int(0, 200),
  imageLimit: int(0, 100),
  imagePolicy: z.enum(['template', 'cover', 'all']).optional(),
  searchDepth: int(1, 5),
  memory: z.array(z.string().max(1000)).max(100),
  automatedLabel: z.boolean(),
  createdAt: short,
})
export const trust = z.enum(['official', 'media', 'unknown'])
export const sourceSchema = z
  .object({
    id: short,
    name: short.trim().min(1),
    url: z.string().max(2048),
    type: z.enum(['rss', 'site', 'search']),
    roleIds: list.min(1),
    selector: short.optional(),
    path: short.optional(),
    trust,
    weight: int(0, 100),
    autoFrequency: z.boolean().optional(),
    frequencyMinutes: int(5, 43200),
    query: long.optional(),
    active: z.boolean(),
  })
  .refine(
    (s) => (s.type === 'search' ? !!s.query?.trim() : /^https?:\/\//i.test(s.url) && URL.canParse(s.url)),
    '请填写有效公开网址或搜索描述',
  )
export const editSchema = z.object({
  title: z.string().trim().min(1).max(500),
  body: z.string().trim().min(1).max(50000),
  tags: list,
  slides: z
    .array(z.object({ title: z.string().max(500), text: long, image: short.optional(), alt: long }))
    .max(10),
  angle: long,
})
export const settingsSchema = z.object({
  dailyBudget: amount,
  monthlyBudget: amount,
  model: short.min(1),
  fastModel: short.min(1),
  imageModel: short.min(1),
  openai: long.optional(),
  tavily: long.optional(),
  xClientId: short.optional(),
  xClientSecret: long.optional(),
})
