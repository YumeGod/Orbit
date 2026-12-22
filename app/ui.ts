import type { Board } from '../lib/shared'
import type { Role, Source, Format } from '../lib/types'
export type Page =
  | 'overview'
  | 'roles'
  | 'intel'
  | 'sources'
  | 'studio'
  | 'review'
  | 'calendar'
  | 'assets'
  | 'analytics'
  | 'settings'
export type Pane = {
  kind: 'topic' | 'draft' | 'role' | 'source' | 'manual' | 'search' | 'logs' | 'create' | 'import'
  id?: string
  role?: Role
  source?: Source
  roleId?: string
  topicIds?: string[]
  format?: Format
}
export type UI = {
  data: Board
  busy: boolean
  admin: boolean
  canReview: boolean
  canEdit: boolean
  dirty: (changed: boolean) => void
  // run throws after displaying a toast on failure. It reloads the board on success.
  run: <T = any>(action: string, body?: object, success?: string) => Promise<T>
  open: (pane: Pane) => void
  close: () => void
  go: (page: Page) => void
  notice: (message: string) => void
  upload: (file: File, roleId?: string) => Promise<string>
}
// API conventions
// run('edit',{id,revision,content:Content}) saves and submits new version
// run('draw',{id,revision,index:number,slide:Slide}) returns asset id (string); save via edit
// run('versions',{id}) returns {id:string,at:string,data:Draft|Role}[] latest first
// run('approve'|'reject'|'schedule'|'pauseDraft'|'submit',{items:[{id,revision}],reason?:string,at?:ISO datetime})
// run('sync',{id}) sync X metrics or reconcile uncertain
// GET /api/export?id=...&kind=zip|txt|md|jpg&index=0&v=revision (&download=1 to download jpg)
// GET /api/asset?id=...
// CSS vars --bg,--card,--text,--muted,--dim,--line,--soft,--accent,--tint,--green,--red,--amber
// classes .btn [.primary | .danger | .small], .icon, .row, .stack, .muted, .hint, .tag, .field; input textarea select styled globally
