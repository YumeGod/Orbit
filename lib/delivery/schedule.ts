import { DateTime } from 'luxon'
import type { Draft, Role } from '../types'
import { presets } from '../shared'

const validTime = /^([01]\d|2[0-3]):[0-5]\d$/
function validSchedule(role: Role) {
  return Boolean(
    role.timezone &&
    role.weekdays.length &&
    validTime.test(role.quietStart) &&
    validTime.test(role.quietEnd) &&
    role.times.every((time) => validTime.test(time)) &&
    Number.isInteger(role.dailyLimit) &&
    role.dailyLimit > 0 &&
    Number.isInteger(role.minInterval) &&
    role.minInterval >= 0,
  )
}

function open(role: Role, at: DateTime) {
  if (!at.isValid || !role.weekdays.includes(at.weekday % 7)) return false
  const { quietStart: start, quietEnd: end } = role
  const time = at.toFormat('HH:mm')
  return start === end || (start < end ? time < start || time >= end : time >= end && time < start)
}

// Weekdays are JS 0 (Sunday) – 6 (Saturday). Quiet intervals include their start only.
export function allowedNow(role: Role, date = new Date()) {
  return validSchedule(role) && open(role, DateTime.fromJSDate(date, { zone: role.timezone }))
}

function occupied(role: Role, drafts: Draft[], scheduled: boolean) {
  const slots: number[] = []
  for (const draft of drafts) {
    if (draft.roleId !== role.id) continue
    const stamp =
      draft.publishedAt ??
      (draft.status === 'sending' || draft.status === 'uncertain' || draft.postIds?.length
        ? (draft.attemptedAt ?? draft.updatedAt)
        : scheduled && draft.status === 'scheduled'
          ? draft.scheduledAt
          : undefined)
    if (stamp) {
      const timestamp = Date.parse(stamp)
      if (!Number.isFinite(timestamp)) throw new Error('排期时间无效，请检查日历')
      slots.push(timestamp)
    }
  }
  return slots.sort((a, b) => a - b)
}

function full(role: Role, day: DateTime, slots: number[]) {
  const start = day.startOf('day').toMillis()
  const end = day.startOf('day').plus({ days: 1 }).toMillis()
  return slots.filter((ts) => ts >= start && ts < end).length >= role.dailyLimit
}

export function limits(role: Role, otherDrafts: Draft[], now: Date): string[] {
  if (!allowedNow(role, now)) return ['当前不在运营时间内，请核对星期、时区和静默时段']
  const times = occupied(role, otherDrafts, false)
  if (full(role, DateTime.fromJSDate(now, { zone: role.timezone }), times)) return ['今日已达发布上限']
  if (times.some((t) => now.valueOf() - t < role.minInterval * 60_000)) return ['尚未达到最小发帖间隔']
  return []
}

function* candidates(role: Role, day: DateTime, minTime: number) {
  if (role.times.length) {
    for (const time of [...new Set(role.times)].sort()) {
      const [hour, minute] = time.split(':').map(Number)
      const local = day.set({ hour, minute })
      // Spring transition may skip a wall-clock slot. Fall transition gets one slot, never two.
      if (local.toFormat('HH:mm') !== time) continue
      const first = local.getPossibleOffsets()[0]
      if (first.toMillis() >= minTime) yield first
    }
  } else {
    const end = day.plus({ days: 1 }).toMillis()
    for (let ts = Math.max(minTime, day.toMillis()); ts < end; ts += 60_000) {
      yield DateTime.fromMillis(ts, { zone: role.timezone })
    }
  }
}

/** Finds an available slot, including unpublished reservations. Exclude a moved draft from drafts. */
export function nextSlot(role: Role, drafts: Draft[], from = new Date()): string {
  const minTime = Math.ceil(from.valueOf() / 60_000) * 60_000
  let day = DateTime.fromMillis(minTime, { zone: role.timezone }).startOf('day')
  if (!day.isValid || !validSchedule(role)) throw new Error('请检查时区、运营日期和发布设置')
  const times = occupied(role, drafts, true)
  const gap = Math.max(role.minInterval, 1) * 60_000
  for (let n = 0; n < 90; n++, day = day.plus({ days: 1 }).startOf('day')) {
    if (!role.weekdays.includes(day.weekday % 7) || full(role, day, times)) continue
    for (const slot of candidates(role, day, minTime)) {
      if (open(role, slot) && times.every((t) => Math.abs(slot.toMillis() - t) >= gap)) {
        return slot.toJSDate().toISOString()
      }
    }
  }
  throw new Error('未来 90 天没有可用时段，请检查排期与静默设置')
}

function rhythm([checkMinutes, searchMinutes, dailyLimit]: number[]) {
  return { checkMinutes, searchMinutes, dailyLimit }
}
export const cadence = {
  flash: rhythm(presets.flash),
  curated: rhythm(presets.curated),
  daily: rhythm(presets.daily),
} as const
