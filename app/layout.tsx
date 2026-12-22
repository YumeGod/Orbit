import './globals.css'
import type { Metadata } from 'next'
export const metadata: Metadata = {
  title: 'Orbit · 运营工作台',
  description: '从发现到发布，管理你的 AI 运营角色',
  icons: { icon: '/orbit.svg' },
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  )
}
