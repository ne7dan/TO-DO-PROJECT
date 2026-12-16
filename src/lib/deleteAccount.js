import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { supabase } from '../supabaseClient'
import { syncCalendarWidget } from './calendarWidget.ios'
import {
  clearCurrentDeviceRevoked,
  forgetDeviceSeen,
  markCurrentDeviceRevoked,
} from './deviceRegistry'
import { cancelTimerNotifications } from './pomodoroBackground.ios'

const LOCAL_KEYS = [
  'todo-recently-deleted',
  'todo-pending-deletes',
  'todo-completed-days',
  'todo-streak-freezes',
  'todo-habits',
  'todo-goal-reminders',
  'focus-timer-runtime',
]

function dropStorageKey(storage, key) {
  try {
    storage.removeItem(key)
  } catch {
    /* private mode */
  }
}

function dropByPrefix(prefix) {
  const keys = []
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key?.startsWith(prefix)) keys.push(key)
    }
  } catch {
    return
  }
  keys.forEach((key) => dropStorageKey(localStorage, key))
}

export function clearLocalAccountData(userId) {
  LOCAL_KEYS.forEach((key) => {
    dropStorageKey(localStorage, key)
    dropStorageKey(sessionStorage, key)
  })
  if (userId) dropByPrefix(`todo-device-seen:${userId}:`)
}

async function clearNativeAccountResidue() {
  if (!Capacitor.isNativePlatform()) return
  try {
    const pending = await LocalNotifications.getPending()
    const notifications = pending?.notifications ?? []
    if (notifications.length) {
      await LocalNotifications.cancel({
        notifications: notifications.map((item) => ({ id: item.id })),
      })
    }
  } catch {
    /* notifications unavailable */
  }
  await cancelTimerNotifications()
  await syncCalendarWidget({
    streak: 0,
    statuses: {},
    goals: [],
    habits: [],
    completedDays: [],
    freezeDates: [],
    counts: {},
    todos: [],
  })
}

export function deleteAccountErrorKey(error) {
  const code = String(error?.code ?? '')
  const message = String(error?.message ?? '')
  if (
    code === 'PGRST202' ||
    /delete_own_account/i.test(message) ||
    /schema cache/i.test(message)
  ) {
    return 'profile.deleteAccountUnavailable'
  }
  return 'profile.deleteAccountFailed'
}

/** Удаляет данные и учётную запись на сервере, затем выходит локально. */
export async function deleteOwnAccount(user) {
  if (!user?.id) return { ok: false, error: { message: 'missing' } }

  markCurrentDeviceRevoked()
  const { error } = await supabase.rpc('delete_own_account')
  if (error) {
    clearCurrentDeviceRevoked()
    return { ok: false, error }
  }

  clearLocalAccountData(user.id)
  forgetDeviceSeen(user.id)
  await clearNativeAccountResidue()
  await supabase.auth.signOut({ scope: 'local' })
  return { ok: true }
}
