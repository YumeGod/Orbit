import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import sharp from 'sharp'
import { guard, identify, login, Denied, sessionID } from '@/lib/access'
import { origin, read, log, pool } from '@/lib/db'
import { hash } from '@/lib/crypto'
import { board, command, authorize } from '@/lib/api'
import { draftOf, roleOf, services, topicsOf, readAsset, required } from '@/lib/services'
import { pack, render } from '@/lib/studio/index'
import { connect, callback } from '@/lib/delivery/accounts'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const json = (data: unknown) =>
  NextResponse.json(data ?? null, { headers: { 'Cache-Control': 'private, no-store' } })
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  path: '/',
  secure: origin().startsWith('https:'),
})
function failed(error: unknown) {
  let message = '操作失败，请稍后再试'
  if (error instanceof z.ZodError) {
    const i = error.issues[0]
    message =
      i?.message && /[\u4e00-\u9fff]/.test(i.message)
        ? i.message
        : '请检查必填项和范围（' + (i?.path.join('.') || '输入数据') + '）'
  } else if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message))
    message = error.message.slice(0, 360)
  else
    console.error(
      'Orbit',
      error instanceof Error ? error.name + ' ' + error.message.slice(0, 200) : 'unknown',
    )
  return NextResponse.json({ error: message }, { status: error instanceof Denied ? error.status : 400 })
}
function binary(bytes: Buffer, type: string, filename?: string) {
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'Content-Disposition': filename
        ? 'attachment; filename="orbit"; filename*=UTF-8\'\'' + encodeURIComponent(filename)
        : 'inline',
    },
  })
}
export async function GET(req: NextRequest) {
  try {
    guard(req)
    const user = await identify(req)
    const { pathname, searchParams: q } = req.nextUrl,
      id = q.get('id') || ''
    if (pathname === '/api/board') return json(await board(user))
    if (pathname === '/api/oauth/callback') {
      authorize(user, 'connect')
      const nonce = req.cookies.get('orbit-oauth')?.value
      if (!nonce) throw Error('授权请求已过期')
      await callback(q.get('code') || '', q.get('state') || '', hash(sessionID(req) + nonce))
      const out = NextResponse.redirect(origin() + '/#settings')
      out.cookies.delete('orbit-oauth')
      return out
    }
    const w = await read()
    if (pathname === '/api/asset') {
      const asset = required(w.assets.find((a) => a.id === id))
      return binary(
        await readAsset(id),
        asset.mime,
        q.has('download') || !asset.mime.startsWith('image/') ? asset.name : undefined,
      )
    }
    if (pathname === '/api/export') {
      const draft = draftOf(w, id),
        role = draft.roleSnapshot || roleOf(w, draft.roleId),
        srv = services(w.settings, draft.roleId)
      const kind = z.enum(['jpg', 'zip', 'txt', 'md']).parse(q.get('kind'))
      if (q.has('v') && Number(q.get('v')) !== draft.revision) throw Error('版本已变化，请刷新')
      if (kind === 'jpg') {
        const index = Number(q.get('index'))
        return binary(
          await render(role, draft, index, srv),
          'image/jpeg',
          q.has('download') ? String(index + 1).padStart(2, '0') + '.jpg' : undefined,
        )
      }
      const buf = await pack(role, draft, topicsOf(w, draft.topicIds), srv, kind)
      await log(user.name, '导出', kind.toUpperCase() + ' · ' + draft.title, draft.roleId, id)
      return binary(
        buf,
        kind === 'zip' ? 'application/zip' : 'text/plain;charset=UTF-8',
        draft.title.slice(0, 60).replace(/[\\/:*?"<>|]/g, '-') + '.' + kind,
      )
    }
    return new Response(null, { status: 404 })
  } catch (e) {
    return failed(e)
  }
}
export async function POST(req: NextRequest) {
  try {
    guard(req)
    const action = req.nextUrl.pathname.split('/').pop() || ''
    if (Number(req.headers.get('content-length')) > 13 * 1024 * 1024)
      throw Error('单份素材请控制在 12 MB 以内')
    if (action === 'login') {
      const token = await login(await req.json()),
        response = json(true)
      response.cookies.set('orbit', token, { ...cookieOptions(), maxAge: 604800 })
      return response
    }
    const user = await identify(req)
    if (action === 'logout') {
      await pool.query('delete from sessions where id=$1', [sessionID(req)])
      const out = json(true)
      out.cookies.delete('orbit')
      return out
    }
    if (action === 'upload') {
      if (user.access === 'reviewer') throw new Denied('审核员不能上传素材')
      const data = await req.formData(),
        file = data.get('file'),
        roleId = String(data.get('roleId') || '')
      if (!(file instanceof File) || file.size > 12 * 1024 * 1024)
        throw Error('请选择 12 MB 以内的图片或字体')
      const w = await read()
      if (roleId) roleOf(w, roleId)
      const input = Buffer.from(await file.arrayBuffer()),
        signature = input.toString('hex', 0, 4)
      let buf: Buffer, mime: string
      if (
        ['00010000', '4f54544f'].includes(signature) &&
        /\.(otf|ttf)$/i.test(file.name) &&
        user.access === 'admin'
      ) {
        mime = signature === '00010000' ? 'font/ttf' : 'font/otf'
        buf = input
      } else {
        const img = sharp(input, { limitInputPixels: 36_000_000 })
        const meta = await img.metadata()
        if (!['jpeg', 'png', 'webp', 'avif'].includes(meta.format || ''))
          throw Error('仅支持 JPG、PNG、WebP 图片或管理员上传的 TTF、OTF 字体')
        buf = await img
          .rotate()
          .resize(3000, 3000, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 96 })
          .toBuffer()
        mime = 'image/webp'
      }
      return json(await services(w.settings, roleId, user.name).saveAsset(buf, mime, file.name.slice(-150)))
    }
    const b = await req.json()
    if (action === 'connect') {
      authorize(user, action)
      const nonce = randomUUID()
      const response = json(await connect(b.id, hash(sessionID(req) + nonce)))
      response.cookies.set('orbit-oauth', nonce, { ...cookieOptions(), maxAge: 600 })
      return response
    }
    return json(await command(user, action, b))
  } catch (e) {
    return failed(e)
  }
}
