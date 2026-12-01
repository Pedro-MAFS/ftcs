import fs from 'node:fs'
import path from 'node:path'
import { read, save } from '../mailbox/storage'
import { isValidTimeLocal } from './workflow-schedule-types'
import type { DailyScheduleSettings } from '../../shared/schedule'

function file(root: string) {
  return path.join(root, 'data', 'prefs', 'daily-suggestion-schedule.json')
}

function validated(settings: DailyScheduleSettings): DailyScheduleSettings {
  if (typeof settings?.enabled !== 'boolean' || typeof settings.timeLocal !== 'string' || !isValidTimeLocal(settings.timeLocal))
    throw new Error('请设置启用状态，并填写有效的每日执行时间')
  return { enabled: settings.enabled, timeLocal: settings.timeLocal.trim() }
}

export function readDailySchedule(root: string): DailyScheduleSettings {
  if (!fs.existsSync(file(root))) return { enabled: true, timeLocal: '07:00' }
  return validated(read(file(root)))
}

export function saveDailySchedule(root: string, settings: DailyScheduleSettings) {
  save(file(root), validated(settings))
}

export function dailyScheduleDue(settings: DailyScheduleSettings, now: Date) {
  const [hours, minutes] = settings.timeLocal.split(':').map(Number)
  return settings.enabled && now.getHours() * 60 + now.getMinutes() >= hours * 60 + minutes
}
