import { supabase } from '../supabaseClient'
import { getDeviceKey } from '../utils/deviceInfo'

const seenKey = (userId, deviceKey) => `todo-device-seen:${userId}:${deviceKey}`

let revoked = false

export function markCurrentDeviceRevoked() {
  revoked = true
}

export function clearCurrentDeviceRevoked() {
  revoked = false
}

export function isCurrentDeviceRevoked() {
  return revoked
}

export function rememberDeviceSeen(userId, deviceKey = getDeviceKey()) {
  if (!userId || !deviceKey) return
  try {
    localStorage.setItem(seenKey(userId, deviceKey), '1')
  } catch {
    // ignore
  }
}

export function forgetDeviceSeen(userId, deviceKey = getDeviceKey()) {
  if (!userId || !deviceKey) return
  try {
    localStorage.removeItem(seenKey(userId, deviceKey))
  } catch {
    // ignore
  }
}

export function wasDeviceSeen(userId, deviceKey = getDeviceKey()) {
  if (!userId || !deviceKey) return false
  try {
    return localStorage.getItem(seenKey(userId, deviceKey)) === '1'
  } catch {
    return false
  }
}

export async function removeUserDevice(userId, device) {
  if (!userId || !device?.id) {
    return { ok: false, error: { message: 'missing' } }
  }
  let query = supabase.from('user_devices').delete().eq('user_id', userId).select('id')
  query = device.device_key
    ? query.eq('device_key', device.device_key)
    : query.eq('id', device.id)
  const { data, error } = await query
  if (error) return { ok: false, error }
  if (!data?.length) return { ok: false, error: { message: 'not_found' } }
  return { ok: true }
}

export async function currentDeviceStillRegistered(userId) {
  const deviceKey = getDeviceKey()
  const { data, error } = await supabase
    .from('user_devices')
    .select('id')
    .eq('user_id', userId)
    .eq('device_key', deviceKey)
    .maybeSingle()
  if (error) return { ok: false, missing: false }
  return { ok: true, missing: !data }
}
