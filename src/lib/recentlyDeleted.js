/** Локальная корзина целей и привычек. Сервер удаляется после короткого окна отмены. */

const TRASH_KEY = 'todo-recently-deleted'
const PENDING_KEY = 'todo-pending-deletes'
const KEEP_MS = 10 * 24 * 60 * 60 * 1000
const MAX_ITEMS = 80

export const UNDO_MS = 5000

function read(key) {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function write(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    // ignore quota
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function freshTrash(list, now = Date.now()) {
  return list.filter((item) => now - (item.deletedAt || 0) < KEEP_MS)
}

export function listDeleted(userId) {
  if (!userId) return []
  const all = read(TRASH_KEY)
  const fresh = freshTrash(all)
  if (fresh.length !== all.length) write(TRASH_KEY, fresh)
  return fresh
    .filter((item) => item.userId === userId)
    .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0))
}

export function rememberDeleted(userId, entry) {
  if (!userId || !entry?.id) return
  const now = Date.now()
  const all = freshTrash(read(TRASH_KEY), now).filter((item) => item.id !== entry.id)
  all.unshift(
    clone({
      ...entry,
      userId,
      deletedAt: entry.deletedAt || now,
    }),
  )
  write(TRASH_KEY, all.slice(0, MAX_ITEMS))
}

export function forgetDeleted(userId, id) {
  if (!userId || !id) return
  write(
    TRASH_KEY,
    read(TRASH_KEY).filter((item) => !(item.userId === userId && item.id === id)),
  )
}

export function listPending(userId) {
  if (!userId) return []
  return read(PENDING_KEY).filter((item) => item.userId === userId)
}

export function savePending(entry) {
  if (!entry?.id) return
  const all = read(PENDING_KEY).filter((item) => item.id !== entry.id)
  all.push(clone(entry))
  write(PENDING_KEY, all)
}

export function dropPending(id) {
  if (!id) return
  write(
    PENDING_KEY,
    read(PENDING_KEY).filter((item) => item.id !== id),
  )
}
