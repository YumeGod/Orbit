import { useId } from 'react'
import type { Role } from '../lib/types'
export function Ribbon({ role: r }: { role: Role }) {
  const id = 'r' + useId().replace(/[^\w]/g, '')
  return (
    <svg
      className="ribbon"
      preserveAspectRatio="none"
      aria-hidden
      viewBox="0 0 290 110"
      style={{ color: r.color }}
    >
      <defs>
        <linearGradient id={id}>
          <stop offset="0" stopColor="currentColor" stopOpacity="0" />
          <stop offset=".55" stopColor="currentColor" stopOpacity=".2" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".63" />
        </linearGradient>
      </defs>
      {Array.from({ length: 28 }, (_, i) => {
        const t = i / 27
        return (
          <path
            key={i}
            d={
              r.avatar === 'bloom'
                ? `M0 ${39 + 57 * t} C100 25 158 ${159 - 113 * t} 202 ${73 - 32 * t} S260 ${-56 + 166 * t} 310 ${35 + 44 * t}`
                : r.avatar === 'stack'
                  ? `M0 ${80 - t * 44} Q94 ${85 + t * 43} 180 ${60 + t * 26} T310 ${55 - t * 86}`
                  : `M0 ${83 - t * 50} C102 ${-26 + 112 * t} 138 ${154 - t * 49} 215 ${56 + t * 21} S262 ${-14 + t * 75} 325 ${38 + t * 14}`
            }
            fill="none"
            stroke={'url(#' + id + ')'}
            strokeWidth=".85"
          />
        )
      })}
    </svg>
  )
}
export function MetricArt({ index: i }: { index: number }) {
  const id = 'm' + useId().replace(/[^\w]/g, '')
  const [a, b] = [
    ['#bdaaff', '#6742ed'],
    ['#86ceff', '#2970ee'],
    ['#ffce82', '#f08328'],
    ['#7be2c1', '#11ab8a'],
  ][i]
  return (
    <svg className="metricArt" aria-hidden viewBox="0 0 104 85">
      <defs>
        <linearGradient id={id} x2=".7" y2="1">
          <stop stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
        <linearGradient id={id + 'w'} x2=".3" y2="1">
          <stop stopColor="white" />
          <stop offset="1" stopColor={a} />
        </linearGradient>
        <pattern
          id={id + 'g'}
          width="11"
          height="11"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(30) skewX(-30)"
        >
          <rect width="11" height="11" fill="none" stroke={b} strokeWidth=".65" opacity=".4" />
        </pattern>
        <radialGradient id={id + 'f'}>
          <stop stopColor={a} stopOpacity=".29" />
          <stop offset="1" stopColor={a} stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="56" cy="53" rx="48" ry="31" fill={'url(#' + id + 'f)'} />
      <path d="M1 53 50 24l54 28-50 31Z" fill={'url(#' + id + 'g)'} />
      <g fill={'url(#' + id + ')'} strokeLinejoin="round">
        {i === 0 ? (
          <g transform="rotate(-9 55 45)">
            {[2, 1, 0].map((k) => (
              <g key={k} transform={`translate(${k * 4} ${k * 7 - 5})`} opacity={1 - k * 0.27}>
                <rect x="27" y="20" width="48" height="38" rx="7" stroke="white" strokeWidth="1.4" />
                {k === 0 && (
                  <g fill="white">
                    <rect x="34" y="28" width="13" height="13" rx="3" opacity=".9" />
                    <path
                      d="M53 31h14M53 38h11M35 48h30"
                      fill="none"
                      stroke="white"
                      opacity=".92"
                      strokeLinecap="round"
                      strokeWidth="3"
                    />
                  </g>
                )}
              </g>
            ))}
          </g>
        ) : i === 1 ? (
          <g>
            <path d="M27 34Q24 31 28 28L48 15Q52 12 56 15L77 28Q81 31 78 34L55 61Q52 65 49 61Z" />
            <path d="m26 31 51 0-25-17Z" fill={'url(#' + id + 'w)'} />
            <path d="m40 31 12 31 12-31Z" fill={a} />
            <path d="m40 31 12-17 12 17Z" fill="white" opacity=".8" />
            <path fill={b} opacity=".55" d="m83 9 2 7 7 2-7 2-2 7-2-7-7-2 7-2Z" />
          </g>
        ) : i === 2 ? (
          <g transform="rotate(12 54 42)">
            <rect x="33" y="16" width="41" height="49" rx="7" />
            <rect x="37" y="21" width="33" height="39" rx="4" fill="white" opacity=".91" />
            <path
              d="M45 33h17M45 40h12M45 47h9"
              fill="none"
              stroke={a}
              strokeLinecap="round"
              strokeWidth="3"
            />
            <rect x="45" y="13" width="17" height="10" rx="4" />
            <circle cx="70" cy="54" r="13" stroke="white" strokeWidth="2" />
            <path d="M70 47v7l5 2" stroke="white" strokeLinecap="round" strokeWidth="2.6" fill="none" />
          </g>
        ) : (
          <g>
            <path d="m20 35 62-21-19 52-19-17Z" />
            <path d="m43 48 2 18 10-11 27-41Z" fill={b} />
            <path d="M20 35 82 14 43 48Z" fill={a} />
            <path d="m43 48 39-34-33 37-4 15Z" fill="white" opacity=".85" />
            <path d="m33 54-10 6m15 1-6 4" stroke={a} strokeWidth="2.6" strokeLinecap="round" />
          </g>
        )}
      </g>
    </svg>
  )
}
