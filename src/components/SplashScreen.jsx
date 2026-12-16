import { useEffect, useState } from 'react'
import { useLocale } from '../i18n/LocaleContext'

const HOLD_MS = 2000
const LEAVE_MS = 560

/**
 * Входная заставка: «Flash Todo».
 * Молнию добавим отдельно позже.
 */
export function SplashScreen() {
  const { t } = useLocale()
  const [phase, setPhase] = useState('show')

  useEffect(() => {
    const hold = window.setTimeout(() => setPhase('leave'), HOLD_MS)
    return () => window.clearTimeout(hold)
  }, [])

  useEffect(() => {
    if (phase !== 'leave') return undefined
    const done = window.setTimeout(() => setPhase('gone'), LEAVE_MS)
    return () => window.clearTimeout(done)
  }, [phase])

  if (phase === 'gone') return null

  return (
    <div
      className={phase === 'leave' ? 'splash-screen splash-screen--leave' : 'splash-screen'}
      aria-hidden="true"
    >
      <div className="splash-stage">
        <h1 className="splash-lockup flex flex-col items-center gap-y-2 font-display text-[3rem] font-semibold leading-none tracking-tight text-ink sm:text-[3.6rem] dark:text-zinc-50">
          <span>{t('header.titleFlash')}</span>
          <span className="flex items-center gap-x-3">
            <span>{t('header.titleTodo')}</span>
            <img
              src="/logo-mark.png"
              alt=""
              width={56}
              height={56}
              className="h-[1.05em] w-[1.05em] shrink-0 object-contain dark:hidden"
              draggable={false}
            />
            <img
              src="/logo-mark-dark.png"
              alt=""
              width={56}
              height={56}
              className="hidden h-[1.05em] w-[1.05em] shrink-0 object-contain dark:block"
              draggable={false}
            />
          </span>
        </h1>
      </div>
    </div>
  )
}
