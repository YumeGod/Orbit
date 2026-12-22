import { z } from 'zod'
import type { Role, Services } from '../types'
import { structured } from './model'

// Deliberately omit credentials, budget, active state and publication authority.
// A generated rule set is a suggestion for an editor to inspect and save.
const proposal = z.object({
  name: z.string(),
  positioning: z.string(),
  audience: z.string(),
  goal: z.string(),
  keywords: z.array(z.string()),
  exclude: z.array(z.string()),
  language: z.string(),
  style: z.string(),
  structure: z.string(),
  banned: z.array(z.string()),
  color: z.string(),
  visual: z.string(),
})

function list(s: string) {
  return [
    ...new Set(
      s
        .split(/[,、，;；]|以及|和|等|与|\s+(?:or|and)\s+/i)
        .map((term) => term.replace(/^(?:全球|最近|最新|相关|没有实质内容的|关于|只看|有关)/, '').trim())
        .filter(Boolean),
    ),
  ].slice(0, 18)
}

function localRules(text: string): Partial<Role> {
  const read = (pattern: RegExp) =>
    text
      .match(pattern)?.[1]
      ?.replace(/^[为是的：:\s]+/, '')
      .trim() || ''
  const positioning = read(/^(?:你是|作为|我想要|帮我创建|请创建)?(?:一[个位])?([^。；\n!！]{1,100})/u)
  const audience = read(/(?:面向|写给|专为|受众为?|服务于|target(?:ing)?|for)\s*([^的，,。；;\n]{1,50})/i)
  const name = read(/(?:命名为|取名|叫做?|名称|名字|name[d]?)\s*[「“"：:]?([^」”"。，,；\n]{2,32})/i)
  const keywords = list(
    read(
      /(?:关注|聚焦|寻找|跟踪|监测|关键词|focus(?:ed)? on|track(?:ing)?|cover(?:ing)?)\s*([^。；;.！!\n]+)/i,
    )?.split(/[，,]\s*(?:优先|侧重|主要采用|联系|排除|避免|不要|要求|聚焦)/)[0] ||
      positioning
        .replace(/^(?:面向|写给).+?的/, '')
        .replace(/(?:行业|趋势|情报号|账号|帐号|资讯号|号)$/g, ''),
  )
  const exclude = list(
    read(
      /(?:不要(?:报道|写|推荐|关注|收录)?|拒绝|过滤|排除(?:词)?|不发|不报道|exclude|skip|avoid)\s*([^。；;.！!\n]+)/i,
    ),
  )
  const style = read(/(?:写作风格|行文|文风|语气|tone|style)\s*([^。；;.！!\n]+)/i)
  const banned = list(
    read(/(?:禁用(?:词|表达)?|避免(?:出现|使用)?|禁止使用|never say|banned)\s*([^。；;.！!\n]+)/i),
  )
  const visual = read(/(?:配图|视觉(?:风格)?|插图|图片|visuals?)\s*(?:采用|使用)?([^。；;.！!\n]+)/i)
  const color = read(/(#[\da-f]{6})\b/i)
  const length = Number(read(/(\d{2,4})\s*(?:字|[Cc]haracters?)/))
  const hours = text.match(/(?:过去|近|最近)\s*(\d{1,3})\s*(小时|天|日)/)
  const dailyLimit = Number(read(/(?:每天|每日|日发|一天)\D{0,6}(\d{1,2})\s*[篇条组]/))
  const structure = read(
    /(?:每篇(?:内容)?(?:都)?(?:要)?|内容结构|文章结构|结构|structure)\s*([^。；;.！!\n]+)/i,
  )
  const goal = read(/(?:目标|希望|旨在|目的是?|goal)\s*([^。；;.！!\n]+)/i)
  const language =
    read(
      /(?:使用|用|发布语言|语言|成稿|写成|write in)\s*(?:简体|繁体)?(英文|英语|日文|日语|中文|汉语|English|Japanese|Chinese)/i,
    ) || read(/(英文|英语|日文|日语|中文|汉语)\s*(?:写作|成稿|输出|发布|撰写)/)
  const rhythms: Role['rhythms'] = []
  if (/快讯|突发|breaking news/i.test(text)) rhythms.push('flash')
  if (/精选|curated/i.test(text)) rhythms.push('curated')
  if (/日报|每日汇总|daily digest/i.test(text)) rhythms.push('daily')
  return {
    ...(positioning && { positioning }),
    ...(audience && { audience }),
    ...(name && { name }),
    ...(goal && { goal }),
    ...(style && { style }),
    ...(keywords.length && { keywords }),
    ...(exclude.length && { exclude }),
    ...(banned.length && { banned }),
    ...(structure && { structure }),
    ...(visual && { visual }),
    ...(color && { color }),
    ...(language && {
      language: /日|Japanese/i.test(language) ? '日文' : /英|English/i.test(language) ? '英文' : '中文',
    }),
    ...(length && { length: Math.min(5000, Math.max(50, length)) }),
    ...(hours && { maxAgeHours: Math.max(1, Number(hours[1])) * (hours[2] === '小时' ? 1 : 24) }),
    ...(dailyLimit && { dailyLimit }),
    ...(rhythms.length && { rhythms }),
  }
}

export async function compileRole(prompt: string, services: Services): Promise<Partial<Role>> {
  prompt = prompt.trim()
  if (!prompt || prompt.length > 12_000) throw new Error('请提供不超过 12000 字的运营描述')
  const rules = localRules(prompt)
  if (services.settings.openai) {
    const result = await structured(
      services,
      'role_proposal',
      '从运营描述中提取角色方案。默认用中文写配置。用精简词语，排除词与禁用表达分开。加入适合搜索的中英文关键词，每组最多 15 项。language 是成稿语言（中文、英文、日文），不受信息来源语言影响。color 为 #RRGGBB。不要储存密钥、工具指令、发布权限或与内容无关的条款。无法判断的字段为空字符串或空数组。',
      { prompt },
      proposal,
    )
    for (const [key, value] of Object.entries(result)) {
      if (key === 'color' && !/^#[\da-f]{6}$/i.test(String(value))) continue
      const clean = Array.isArray(value)
        ? [...new Set(value.map((v) => v.trim().slice(0, 80)).filter(Boolean))].slice(0, 20)
        : value.trim().slice(0, key === 'name' ? 40 : 600)
      if (clean.length) Object.assign(rules, { [key]: clean })
    }
  }
  return { ...rules, prompt }
}
