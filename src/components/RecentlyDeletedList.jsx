import { useLocale } from '../i18n/LocaleContext'

function stripDot(value) {
  return String(value || '').replace(/\./g, '').trim()
}

function formatStamp(date, localeTag, timeLabel) {
  if (!date || Number.isNaN(date.getTime())) return ''
  const day = String(date.getDate()).padStart(2, '0')
  const monthNum = String(date.getMonth() + 1).padStart(2, '0')
  const weekday = stripDot(
    date.toLocaleDateString(localeTag, { weekday: 'short' }),
  )
  const month = stripDot(date.toLocaleDateString(localeTag, { month: 'short' }))
  const time =
    timeLabel ||
    date.toLocaleTimeString(localeTag, { hour: '2-digit', minute: '2-digit' })
  return `${day}.${monthNum}.${date.getFullYear()} ${weekday} ${month} ${time}`
}

function itemStamp(item, localeTag) {
  const reminderTime =
    item.reminder?.time ||
    Object.values(item.reminders || {}).find((cfg) => cfg?.time)?.time
  const deleted = item.deletedAt ? new Date(item.deletedAt) : null
  const deletedTime =
    deleted && !Number.isNaN(deleted.getTime())
      ? deleted.toLocaleTimeString(localeTag, { hour: '2-digit', minute: '2-digit' })
      : ''
  const goalKey = item.kind === 'habit' ? '' : item.todo?.date
  if (/^\d{4}-\d{2}-\d{2}$/.test(goalKey || '')) {
    const [year, month, day] = goalKey.split('-').map(Number)
    return formatStamp(
      new Date(year, month - 1, day),
      localeTag,
      reminderTime || deletedTime,
    )
  }
  if (!deleted) return reminderTime || ''
  return formatStamp(deleted, localeTag, reminderTime)
}

function itemText(item) {
  if (item.kind === 'habit') return item.habit?.text || ''
  return item.todo?.text || ''
}

export function RecentlyDeletedList({ items, onRestore, onForget }) {
  const { t, localeTag } = useLocale()

  if (!items?.length) {
    return (
      <p className="text-xs text-muted dark:text-zinc-500">{t('trash.keep')}</p>
    )
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted dark:text-zinc-500">{t('trash.keep')}</p>
      <ul className="space-y-[0.675rem]">
        {items.map((item) => {
          const bits = []
          if (item.kind === 'habit' || item.habitSkip) bits.push(t('todo.habitBadge'))
          const stamp = itemStamp(item, localeTag)
          if (stamp) bits.push(stamp)

          return (
            <li
              key={item.id}
              className="rounded-2xl border border-[var(--border-color)] px-[1.125rem] py-[1.125rem]"
            >
              <p className="text-[1.0125rem] font-medium leading-snug text-ink dark:text-zinc-50 line-clamp-3">
                {itemText(item)}
              </p>
              {bits.length > 0 && (
                <p className="mt-[0.45rem] text-[0.7875rem] text-muted dark:text-zinc-400">
                  {bits.join(' · ')}
                </p>
              )}
              <div className="mt-[1.125rem] flex items-center gap-[0.9rem]">
                <button
                  type="button"
                  onClick={() => onRestore?.(item)}
                  className="text-[0.9rem] font-semibold text-[var(--accent-color)]"
                >
                  {t('trash.restore')}
                </button>
                <button
                  type="button"
                  onClick={() => onForget?.(item.id)}
                  className="text-[0.9rem] font-medium text-muted dark:text-zinc-400"
                >
                  {t('trash.forget')}
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
