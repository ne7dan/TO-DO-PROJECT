import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Monitor, Moon, Sun, Trash2, X } from 'lucide-react'
import { supabase } from '../supabaseClient'
import { useLocale } from '../i18n/LocaleContext'
import { getDeviceKey, dedupeDevicesByLabel } from '../utils/deviceInfo'
import { deleteAccountErrorKey, deleteOwnAccount } from '../lib/deleteAccount'
import {
  clearCurrentDeviceRevoked,
  forgetDeviceSeen,
  markCurrentDeviceRevoked,
  removeUserDevice,
} from '../lib/deviceRegistry'
import {
  NICKNAME_MAX,
  NICKNAME_MIN,
  sanitizeNicknameInput,
  validateNickname,
} from '../utils/nickname'
import { isNicknameAvailable } from '../lib/nicknameAvailability'
import {
  clearLoginFailures,
  getLoginLockStatus,
  isAuthBanError,
  recordLoginFailure,
} from '../utils/loginLockout'
import { ACCENTS, BG_THEMES } from '../utils/appearance'
import { isNetworkError } from '../utils/authErrors'
import { PullToRefresh } from './PullToRefresh'
import { RecentlyDeletedList } from './RecentlyDeletedList'

const fieldClass =
  'w-full rounded-xl border border-[var(--border-color)] bg-transparent px-3.5 py-3 text-sm text-ink dark:text-zinc-50 outline-none focus:ring-2 focus:ring-[var(--accent-glow)]'

const FORBIDDEN = /[^\p{L}\p{N}_-]/u

const segmentWrap =
  'flex rounded-xl border border-[var(--border-color)] p-1 bg-[color-mix(in_srgb,var(--bg-warm)_70%,transparent)]'

const sectionTitleClass =
  'font-display text-base font-semibold tracking-tight text-ink dark:text-zinc-50'

function formatDate(value, localeTag) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString(localeTag, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function SegmentButton({ active, onClick, children, className = '' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={[
        'flex-1 rounded-lg py-2.5 text-sm font-medium transition-colors',
        active
          ? 'bg-[var(--bg-card)] text-ink shadow-sm dark:bg-zinc-800 dark:text-zinc-50'
          : 'text-muted hover:text-ink-soft',
        className,
      ].join(' ')}
    >
      {children}
    </button>
  )
}

/**
 * Модалка профиля: аккаунт + отдельная вкладка оформления.
 */
export function ProfileModal({
  user,
  open,
  onClose,
  onRequestPasswordReset,
  isDark,
  onModeChange,
  bgTheme,
  accent,
  onBgThemeChange,
  onAccentChange,
  deletedItems = [],
  onRestoreDeleted,
  onForgetDeleted,
  onSignOut,
}) {
  const { locale, t, localeTag, setLocale } = useLocale()
  const [tab, setTab] = useState('account')
  const [profile, setProfile] = useState(null)
  const [devices, setDevices] = useState([])
  const [removingId, setRemovingId] = useState(null)
  const [deletingAccount, setDeletingAccount] = useState(false)
  const [deleteArmed, setDeleteArmed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState(null)
  const [error, setError] = useState(null)
  const [resetting, setResetting] = useState(false)

  const [nickDraft, setNickDraft] = useState('')
  const [nickPassword, setNickPassword] = useState('')
  const [forbiddenChars, setForbiddenChars] = useState(false)
  const [savingNick, setSavingNick] = useState(false)
  const [panel, setPanel] = useState('main')
  const scrollRef = useRef(null)
  const deletedScrollRef = useRef(null)
  const sheetRef = useRef(null)
  const pageRef = useRef(null)
  const scrimRef = useRef(null)
  const panelRef = useRef('main')
  const edgeBackRef = useRef(() => {})
  const slideAwayRef = useRef(() => {})

  const currentKey = getDeviceKey()
  const showAppearance =
    typeof onModeChange === 'function' ||
    typeof onBgThemeChange === 'function' ||
    typeof onAccentChange === 'function'

  const loadProfile = useCallback(
    async ({ soft = false } = {}) => {
      if (!user?.id) return
      if (!soft) {
        setLoading(true)
        setNickPassword('')
        setForbiddenChars(false)
      }
      setError(null)
      if (!soft) setStatus(null)

      const [{ data: profileRow }, { data: deviceRows, error: devicesError }] =
        await Promise.all([
          supabase
            .from('profiles')
            .select('nickname, email, created_at')
            .eq('id', user.id)
            .maybeSingle(),
          supabase
            .from('user_devices')
            .select('*')
            .eq('user_id', user.id)
            .order('last_seen', { ascending: false }),
        ])

      if (devicesError) {
        setError(devicesError.message)
      }

      const nextProfile =
        profileRow ?? {
          nickname: user.user_metadata?.nickname ?? null,
          email: user.email,
          created_at: user.created_at,
        }

      setProfile(nextProfile)
      if (!soft) {
        setNickDraft(nextProfile.nickname || user.user_metadata?.nickname || '')
      }
      setDevices(dedupeDevicesByLabel(deviceRows ?? [], currentKey))
      setLoading(false)
    },
    [user, currentKey],
  )

  const removeDevice = useCallback(
    async (device) => {
      if (!user?.id || !device?.id || removingId) return
      const isCurrent = device.device_key === currentKey
      setRemovingId(device.id)
      setError(null)
      if (isCurrent) markCurrentDeviceRevoked()
      const result = await removeUserDevice(user.id, device)
      setRemovingId(null)
      if (!result.ok) {
        if (isCurrent) clearCurrentDeviceRevoked()
        setError(
          result.error?.message === 'not_found'
            ? t('profile.deviceRemoveFailed')
            : result.error?.message || t('profile.deviceRemoveFailed'),
        )
        return
      }
      setDevices((prev) => prev.filter((item) => item.id !== device.id))
      if (isCurrent) {
        forgetDeviceSeen(user.id, device.device_key)
        await onSignOut?.()
      }
    },
    [currentKey, onSignOut, removingId, t, user?.id],
  )

  const deleteAccount = useCallback(async () => {
    if (!user?.id || deletingAccount) return
    setDeletingAccount(true)
    setError(null)
    setStatus(null)
    const result = await deleteOwnAccount(user)
    if (!result.ok) {
      setDeletingAccount(false)
      setError(t(deleteAccountErrorKey(result.error)))
    }
  }, [deletingAccount, t, user])

  useEffect(() => {
    if (!open) {
      setDeleteArmed(false)
      return
    }
    setTab('account')
  }, [open])

  useEffect(() => {
    if (!open) return undefined

    const scrollY = window.scrollY
    const body = document.body
    const html = document.documentElement
    const prev = {
      bodyOverflow: body.style.overflow,
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyWidth: body.style.width,
      bodyPaddingRight: body.style.paddingRight,
      htmlOverflow: html.style.overflow,
      htmlOverscroll: html.style.overscrollBehavior,
    }
    const gutter = Math.max(0, window.innerWidth - html.clientWidth)

    body.style.overflow = 'hidden'
    html.style.overflow = 'hidden'
    html.style.overscrollBehavior = 'none'
    if (gutter > 0) body.style.paddingRight = `${gutter}px`
    body.style.position = 'fixed'
    body.style.top = `-${scrollY}px`
    body.style.width = '100%'

    return () => {
      body.style.overflow = prev.bodyOverflow
      body.style.position = prev.bodyPosition
      body.style.top = prev.bodyTop
      body.style.width = prev.bodyWidth
      body.style.paddingRight = prev.bodyPaddingRight
      html.style.overflow = prev.htmlOverflow
      html.style.overscrollBehavior = prev.htmlOverscroll
      window.scrollTo(0, scrollY)
    }
  }, [open])

  useEffect(() => {
    if (!open || !user?.id) return
    let cancelled = false

    void loadProfile().then(() => {
      if (cancelled) return
    })

    return () => {
      cancelled = true
    }
  }, [open, user?.id, loadProfile])

  useEffect(() => {
    if (!open) setPanel('main')
  }, [open])

  edgeBackRef.current = () => {
    if (panelRef.current === 'deleted') setPanel('main')
    else onClose?.()
  }
  panelRef.current = panel

  useEffect(() => {
    if (!open) return undefined
    const root = sheetRef.current
    if (!root) return undefined

    const EASE = 'transform 0.34s cubic-bezier(0.32, 0.72, 0, 1)'
    const EDGE = 28
    let tracking = false
    let horizontal = false
    let startX = 0
    let startY = 0
    let lastX = 0
    let lastT = 0
    let velocity = 0
    let activeEl = null

    const layer = () =>
      panelRef.current === 'deleted' && pageRef.current
        ? pageRef.current
        : root

    const paintScrim = (x) => {
      const scrim = scrimRef.current
      if (!scrim) return
      if (panelRef.current === 'deleted') {
        scrim.style.opacity = '0'
        return
      }
      const progress = Math.min(1, Math.max(0, x / window.innerWidth))
      scrim.style.opacity = String(1 - progress)
    }

    const paint = (el, x, animate) => {
      if (!el) return
      const px = Math.round(Math.max(0, Math.min(x, window.innerWidth)))
      el.style.transition = animate ? EASE : 'none'
      if (px > 0) {
        el.classList.add('profile-ios-sheet--swipe')
        el.style.transform = `translate3d(${px}px, 0, 0)`
      } else {
        el.style.transform = 'translate3d(0, 0, 0)'
        if (!animate) el.classList.remove('profile-ios-sheet--swipe')
      }
      paintScrim(panelRef.current === 'deleted' ? 0 : px)
    }

    const release = (el) => {
      if (!el) return
      el.style.transition = 'none'
      el.style.transform = ''
      el.classList.remove('profile-ios-sheet--swipe')
      paintScrim(0)
    }

    const finishOff = (el) => {
      let settled = false
      const done = (event) => {
        if (event && event.propertyName && event.propertyName !== 'transform') return
        if (settled) return
        settled = true
        el.removeEventListener('transitionend', done)
        edgeBackRef.current()
      }
      el.addEventListener('transitionend', done)
      window.setTimeout(done, 400)
    }

    const slideAway = () => {
      const el = layer()
      if (!el) {
        edgeBackRef.current()
        return
      }
      paint(el, window.innerWidth, true)
      finishOff(el)
    }

    const onStart = (event) => {
      const touch = event.touches[0]
      if (!touch || touch.clientX > EDGE) {
        tracking = false
        return
      }
      tracking = true
      horizontal = false
      startX = touch.clientX
      startY = touch.clientY
      lastX = touch.clientX
      lastT = performance.now()
      velocity = 0
      activeEl = layer()
      if (activeEl) activeEl.style.transition = 'none'
    }

    const onMove = (event) => {
      if (!tracking || !activeEl) return
      const touch = event.touches[0]
      if (!touch) return
      const dx = touch.clientX - startX
      const dy = touch.clientY - startY
      const now = performance.now()
      const dt = Math.max(1, now - lastT)
      velocity = (touch.clientX - lastX) / dt
      lastX = touch.clientX
      lastT = now
      if (!horizontal) {
        if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) {
          tracking = false
          return
        }
        if (dx > 12 && dx > Math.abs(dy) * 1.2) horizontal = true
        else return
      }
      if (dx <= 0) {
        paint(activeEl, 0, false)
        return
      }
      event.preventDefault()
      event.stopPropagation()
      paint(activeEl, dx, false)
    }

    const onEnd = (event) => {
      if (!tracking || !activeEl) return
      const touch = event.changedTouches[0]
      const dx = touch ? touch.clientX - startX : 0
      const el = activeEl
      const width = window.innerWidth
      const shouldBack =
        horizontal && (dx >= width * 0.33 || (dx > 48 && velocity > 0.45))
      tracking = false
      horizontal = false
      activeEl = null
      if (!shouldBack) {
        paint(el, 0, true)
        const done = (ev) => {
          if (ev.propertyName !== 'transform') return
          el.removeEventListener('transitionend', done)
          release(el)
        }
        el.addEventListener('transitionend', done)
        return
      }
      paint(el, width, true)
      finishOff(el)
    }

    slideAwayRef.current = slideAway
    root.addEventListener('touchstart', onStart, { capture: true, passive: true })
    root.addEventListener('touchmove', onMove, { capture: true, passive: false })
    root.addEventListener('touchend', onEnd, { capture: true, passive: true })
    root.addEventListener('touchcancel', onEnd, { capture: true, passive: true })
    return () => {
      release(root)
      root.removeEventListener('touchstart', onStart, { capture: true })
      root.removeEventListener('touchmove', onMove, { capture: true })
      root.removeEventListener('touchend', onEnd, { capture: true })
      root.removeEventListener('touchcancel', onEnd, { capture: true })
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open || panel !== 'deleted') return undefined
    const page = pageRef.current
    if (!page) return undefined
    page.classList.add('profile-ios-sheet--swipe')
    page.style.transition = 'none'
    page.style.transform = 'translate3d(100%, 0, 0)'
    let second = 0
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        page.style.transition = 'transform 0.34s cubic-bezier(0.32, 0.72, 0, 1)'
        page.style.transform = 'translate3d(0, 0, 0)'
      })
    })
    const done = (event) => {
      if (event.propertyName !== 'transform') return
      page.removeEventListener('transitionend', done)
      const matrix = new DOMMatrix(window.getComputedStyle(page).transform)
      if (Math.abs(matrix.m41) > 1) return
      page.style.transition = 'none'
      page.style.transform = ''
      page.classList.remove('profile-ios-sheet--swipe')
    }
    page.addEventListener('transitionend', done)
    return () => {
      window.cancelAnimationFrame(first)
      window.cancelAnimationFrame(second)
      page.removeEventListener('transitionend', done)
    }
  }, [open, panel])

  if (!open) return null

  const nickname =
    profile?.nickname || user.user_metadata?.nickname || '—'
  const email = profile?.email || user.email || '—'

  const handleNicknameInput = (e) => {
    const raw = e.target.value
    if (FORBIDDEN.test(raw)) setForbiddenChars(true)
    setNickDraft(sanitizeNicknameInput(raw))
  }

  const handleChangeNickname = async (e) => {
    e.preventDefault()
    setError(null)
    setStatus(null)

    const nick = nickDraft.trim()
    const nickError = validateNickname(nick)
    if (nickError === 'empty') {
      setError(t('auth.nicknameRequired'))
      return
    }
    if (nickError === 'tooShort') {
      setError(t('auth.nicknameTooShort', { n: NICKNAME_MIN }))
      return
    }
    if (nickError === 'invalidChars') {
      setError(t('auth.nicknameInvalid'))
      setForbiddenChars(true)
      return
    }

    if (!nickPassword) {
      setError(t('profile.passwordRequired'))
      return
    }

    if (!email || email === '—') {
      setError(t('profile.noEmail'))
      return
    }

    if (nick.toLowerCase() === String(nickname).toLowerCase()) {
      setError(t('profile.nicknameUnchanged'))
      return
    }

    setSavingNick(true)

    const loginKey = String(email).trim().toLowerCase()
    const lock = await getLoginLockStatus(loginKey)
    if (lock.locked) {
      setSavingNick(false)
      const sec = lock.retryAfterSeconds || 180
      const m = Math.floor(sec / 60)
      const r = sec % 60
      const time = `${m}:${String(r).padStart(2, '0')}`
      setError(t('auth.loginLocked', { time }))
      return
    }

    const { error: authError } = await supabase.auth.signInWithPassword({
      email: loginKey,
      password: nickPassword,
    })
    if (authError) {
      setSavingNick(false)
      if (isAuthBanError(authError.message)) {
        setError(t('auth.loginLockedShort'))
        return
      }
      const afterFail = await recordLoginFailure(loginKey)
      if (afterFail.locked) {
        const sec = afterFail.retryAfterSeconds || 180
        const m = Math.floor(sec / 60)
        const r = sec % 60
        const time = `${m}:${String(r).padStart(2, '0')}`
        setError(t('auth.loginLocked', { time }))
        return
      }
      setError(t('profile.wrongPassword'))
      return
    }

    await clearLoginFailures(loginKey)

    const { data: taken } = await supabase
      .from('profiles')
      .select('id')
      .ilike('nickname', nick)
      .maybeSingle()

    if (taken && taken.id !== user.id) {
      setSavingNick(false)
      setError(t('auth.nicknameTaken'))
      return
    }

    const free = await isNicknameAvailable(nick, user.id)
    if (!free) {
      setSavingNick(false)
      setError(t('auth.nicknameTaken'))
      return
    }

    const { error: profileError } = await supabase
      .from('profiles')
      .upsert({
        id: user.id,
        nickname: nick,
        email: String(email).trim().toLowerCase(),
      })

    if (profileError) {
      setSavingNick(false)
      const takenDb =
        profileError.code === '23505' ||
        /duplicate|unique/i.test(profileError.message)
      setError(takenDb ? t('auth.nicknameTaken') : profileError.message)
      return
    }

    const { error: metaError } = await supabase.auth.updateUser({
      data: { nickname: nick },
    })

    setSavingNick(false)

    if (metaError) {
      setError(metaError.message)
      return
    }

    setProfile((prev) => ({ ...(prev || {}), nickname: nick }))
    setNickPassword('')
    setStatus(t('profile.nicknameUpdated'))
  }

  const handleResetPassword = async () => {
    setResetting(true)
    setError(null)
    setStatus(null)
    const result = await onRequestPasswordReset(email)
    setResetting(false)
    if (!result?.ok) {
      setError(
        result?.error === 'email_rate_limit'
          ? t('auth.emailRateLimit')
          : result?.error || t('auth.resetFailed'),
      )
      return
    }
    setStatus(t('auth.resetEmailSent'))
  }

  return (
    <div className="fixed inset-0 z-[80] overflow-hidden">
      <div
        ref={scrimRef}
        className="absolute inset-0 bg-black/30"
        style={{ opacity: 0 }}
        aria-hidden
      />
      <div
        ref={sheetRef}
        className="profile-ios-sheet absolute inset-0 flex flex-col overscroll-none"
        role="dialog"
        aria-modal="true"
        aria-label={t('profile.title')}
        onWheel={(e) => {
          if (e.target === e.currentTarget) e.preventDefault()
        }}
        onTouchMove={(e) => {
          if (e.target === e.currentTarget) e.preventDefault()
        }}
      >
      <div
        className="mx-auto flex h-full min-h-0 w-full max-w-md flex-col overflow-hidden overscroll-contain px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6"
        inert={panel === 'deleted' ? true : undefined}
      >
        <div className="flex items-start justify-between gap-3 shrink-0">
          <div>
            <p className="text-[10px] uppercase tracking-[0.16em] text-muted dark:text-zinc-400">
              {t('profile.title')}
            </p>
            <h2 className="mt-0.5 font-display text-xl font-semibold text-ink dark:text-zinc-50">
              {nickname}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('profile.close')}
            className="btn-danger-hover p-2 rounded-xl text-muted"
          >
            <X size={18} />
          </button>
        </div>

        {showAppearance && (
          <div className={`${segmentWrap} mt-5 shrink-0`} role="tablist">
            <SegmentButton
              active={tab === 'account'}
              onClick={() => setTab('account')}
            >
              {t('profile.account')}
            </SegmentButton>
            <SegmentButton
              active={tab === 'appearance'}
              onClick={() => setTab('appearance')}
            >
              {t('profile.appearance')}
            </SegmentButton>
          </div>
        )}

        <div
          ref={scrollRef}
          className="relative mt-5 min-h-0 w-full min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain touch-pan-y profile-scroll"
        >
          <PullToRefresh
            scrollRef={scrollRef}
            enabled={tab !== 'appearance'}
            onRefresh={() => loadProfile({ soft: true })}
          >
          <div className="w-full min-w-0 space-y-5 pb-1">
          {tab === 'account' || !showAppearance ? (
            <>
              <button
                type="button"
                onClick={() => setPanel('deleted')}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-color)] px-4 py-3.5 text-left"
              >
                <span className="text-sm font-medium text-ink dark:text-zinc-50">
                  {t('trash.title')}
                </span>
                <span className="flex items-center gap-1 text-sm tabular-nums text-muted dark:text-zinc-400">
                  {deletedItems.length}
                  <ChevronRight size={16} />
                </span>
              </button>
              <section className="space-y-2">
                <h3 className={sectionTitleClass}>
                  {t('profile.account')}
                </h3>
                <dl className="rounded-xl border border-[var(--border-color)] bg-transparent px-4 py-4 space-y-3 text-sm">
                  <div className="flex min-w-0 justify-between gap-3">
                    <dt className="shrink-0 text-muted dark:text-zinc-400">
                      {t('auth.email')}
                    </dt>
                    <dd className="min-w-0 text-right text-ink dark:text-zinc-100 font-medium truncate">
                      {email}
                    </dd>
                  </div>
                  <div className="flex min-w-0 justify-between gap-3">
                    <dt className="shrink-0 text-muted dark:text-zinc-400">
                      {t('profile.createdAt')}
                    </dt>
                    <dd className="min-w-0 text-right text-ink dark:text-zinc-100 tabular-nums truncate">
                      {formatDate(
                        profile?.created_at || user.created_at,
                        localeTag,
                      )}
                    </dd>
                  </div>
                  <div className="flex min-w-0 justify-between gap-3">
                    <dt className="shrink-0 text-muted dark:text-zinc-400">
                      {t('profile.lastSignIn')}
                    </dt>
                    <dd className="min-w-0 text-right text-ink dark:text-zinc-100 tabular-nums truncate">
                      {formatDate(user.last_sign_in_at, localeTag)}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="space-y-2">
                <h3 className={sectionTitleClass}>
                  {t('profile.changeNickname')}
                </h3>
                <form
                  onSubmit={(e) => void handleChangeNickname(e)}
                  className="rounded-xl border border-[var(--border-color)] bg-transparent px-4 py-4 space-y-3"
                >
                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase tracking-[0.16em] text-muted dark:text-zinc-400">
                      {t('auth.nickname')}
                    </span>
                    <input
                      type="text"
                      value={nickDraft}
                      onChange={handleNicknameInput}
                      maxLength={NICKNAME_MAX}
                      minLength={NICKNAME_MIN}
                      className={fieldClass}
                      autoComplete="username"
                      spellCheck={false}
                    />
                    {forbiddenChars && (
                      <p
                        className="text-sm text-rose-600 dark:text-rose-400"
                        role="alert"
                      >
                        {t('auth.nicknameForbiddenTyped')}
                      </p>
                    )}
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase tracking-[0.16em] text-muted dark:text-zinc-400">
                      {t('profile.confirmWithPassword')}
                    </span>
                    <input
                      type="password"
                      value={nickPassword}
                      onChange={(e) => setNickPassword(e.target.value)}
                      className={fieldClass}
                      autoComplete="current-password"
                      placeholder={t('profile.passwordPlaceholder')}
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={savingNick || loading}
                    className="w-full rounded-xl bg-ink dark:bg-zinc-100 text-white dark:text-zinc-900 py-2.5 text-sm font-medium disabled:opacity-50"
                  >
                    {savingNick ? t('auth.loading') : t('profile.saveNickname')}
                  </button>
                </form>
                {status && (
                  <p
                    className="text-sm text-[#3A5F73] dark:text-sky-300"
                    role="status"
                  >
                    {status}
                  </p>
                )}
                {error && (
                  <p
                    className="text-sm text-rose-600 dark:text-rose-400"
                    role="alert"
                  >
                    {isNetworkError(error) ? t('auth.networkError') : error}
                  </p>
                )}
              </section>

              <section className="space-y-2">
                <h3 className={sectionTitleClass}>
                  {t('profile.devices')}
                </h3>
                {loading ? (
                  <p className="rounded-xl border border-[var(--border-color)] bg-transparent px-4 py-4 text-sm text-muted dark:text-zinc-400">
                    {t('auth.loading')}
                  </p>
                ) : devices.length === 0 ? (
                  <p className="rounded-xl border border-[var(--border-color)] bg-transparent px-4 py-4 text-sm text-muted dark:text-zinc-400">
                    {t('profile.noDevices')}
                  </p>
                ) : (
                  <ul className="rounded-xl border border-[var(--border-color)] bg-transparent px-4 py-3 space-y-1">
                    {devices.map((device) => {
                      const isCurrent = device.device_key === currentKey
                      return (
                        <li
                          key={device.id}
                          className="flex items-start gap-3 py-2.5"
                        >
                          <Monitor
                            size={18}
                            className="mt-0.5 shrink-0 text-muted dark:text-zinc-400"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-ink dark:text-zinc-100 truncate">
                              {device.label}
                              {isCurrent && (
                                <span className="ml-2 text-[10px] uppercase tracking-wide text-[#3A5F73] dark:text-sky-300">
                                  {t('profile.thisDevice')}
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-muted dark:text-zinc-400 mt-0.5">
                              {t('profile.lastSeen')}:{' '}
                              {formatDate(device.last_seen, localeTag)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void removeDevice(device)}
                            disabled={removingId === device.id}
                            aria-label={t('profile.removeDevice')}
                            title={t('profile.removeDevice')}
                            className="btn-danger-hover mt-0.5 shrink-0 rounded-lg p-1.5 text-muted disabled:opacity-40"
                          >
                            <Trash2 size={16} strokeWidth={1.75} />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>

              <section className="space-y-2 pt-1 pb-1">
                <h3 className={sectionTitleClass}>
                  {t('profile.security')}
                </h3>
                <p className="text-xs text-muted dark:text-zinc-400">
                  {t('profile.changePasswordHint')}
                </p>
                <button
                  type="button"
                  disabled={resetting || !email || email === '—'}
                  onClick={() => void handleResetPassword()}
                  className="w-full rounded-xl border border-[var(--border-color)] bg-surface dark:bg-zinc-800 px-3 py-2.5 text-sm font-medium text-ink dark:text-zinc-100 hover:bg-canvas-warm dark:hover:bg-zinc-700 disabled:opacity-50"
                >
                  {resetting ? t('auth.loading') : t('profile.changePassword')}
                </button>
                {deleteArmed ? (
                  <div className="space-y-2 pt-1">
                    <p className="text-xs text-muted dark:text-zinc-400">
                      {t('profile.deleteAccountHint')}
                    </p>
                    <button
                      type="button"
                      disabled={deletingAccount}
                      onClick={() => void deleteAccount()}
                      className="w-full rounded-xl bg-rose-600 px-3 py-2.5 text-sm font-medium text-white disabled:opacity-50"
                    >
                      {deletingAccount
                        ? t('auth.loading')
                        : t('profile.deleteAccountConfirm')}
                    </button>
                    <button
                      type="button"
                      disabled={deletingAccount}
                      onClick={() => setDeleteArmed(false)}
                      className="w-full rounded-xl px-3 py-2 text-sm font-medium text-muted disabled:opacity-50"
                    >
                      {t('profile.deleteAccountCancel')}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={deletingAccount}
                    onClick={() => {
                      setError(null)
                      setStatus(null)
                      setDeleteArmed(true)
                    }}
                    className="w-full rounded-xl px-3 py-2.5 text-sm font-medium text-rose-600 dark:text-rose-400"
                  >
                    {t('profile.deleteAccount')}
                  </button>
                )}
                {(status || error) && (
                  <div className="space-y-1">
                    {status && (
                      <p
                        className="text-sm text-[#3A5F73] dark:text-sky-300"
                        role="status"
                      >
                        {status}
                      </p>
                    )}
                    {error && (
                      <p
                        className="text-sm text-rose-600 dark:text-rose-400"
                        role="alert"
                      >
                        {isNetworkError(error) ? t('auth.networkError') : error}
                      </p>
                    )}
                  </div>
                )}
              </section>
            </>
          ) : (
            <div className="animate-fade-in space-y-5">
              <section className="space-y-2">
                <h3 className={sectionTitleClass}>
                  {t('profile.language')}
                </h3>
                <div className={segmentWrap}>
                  <SegmentButton
                    active={locale === 'ru'}
                    onClick={() => setLocale('ru')}
                  >
                    {t('profile.lang.ru')}
                  </SegmentButton>
                  <SegmentButton
                    active={locale === 'en'}
                    onClick={() => setLocale('en')}
                  >
                    {t('profile.lang.en')}
                  </SegmentButton>
                </div>
              </section>

              {typeof onModeChange === 'function' && (
                <section className="space-y-2">
                  <h3 className={sectionTitleClass}>
                    {t('profile.mode')}
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onModeChange('light')}
                      aria-pressed={!isDark}
                      className={[
                        'flex items-center gap-2.5 rounded-xl border px-3.5 py-3 text-left transition-colors',
                        !isDark
                          ? 'border-[color-mix(in_srgb,var(--accent-color)_55%,var(--border-color))] bg-[var(--accent-soft)] text-ink'
                          : 'border-[var(--border-color)] text-muted hover:bg-[var(--bg-warm)]',
                      ].join(' ')}
                    >
                      <Sun size={18} strokeWidth={1.75} className="shrink-0" />
                      <span className="text-sm font-medium">
                        {t('profile.mode.light')}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onModeChange('dark')}
                      aria-pressed={isDark}
                      className={[
                        'flex items-center gap-2.5 rounded-xl border px-3.5 py-3 text-left transition-colors',
                        isDark
                          ? 'border-[color-mix(in_srgb,var(--accent-color)_55%,var(--border-color))] bg-[var(--accent-soft)] text-ink'
                          : 'border-[var(--border-color)] text-muted hover:bg-[var(--bg-warm)]',
                      ].join(' ')}
                    >
                      <Moon size={18} strokeWidth={1.75} className="shrink-0" />
                      <span className="text-sm font-medium">
                        {t('profile.mode.dark')}
                      </span>
                    </button>
                  </div>
                </section>
              )}

              {typeof onBgThemeChange === 'function' && (
                <section className="space-y-2">
                  <h3 className={sectionTitleClass}>
                    {t('appearance.theme')}
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {BG_THEMES.map((theme) => {
                      const active = bgTheme === theme.id
                      const swatch = isDark
                        ? theme.swatchDark
                        : theme.swatchLight
                      const label = t(`appearance.theme.${theme.id}`)
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          onClick={() => onBgThemeChange(theme.id)}
                          aria-pressed={active}
                          title={label}
                          className={[
                            'flex min-w-0 flex-col items-center gap-2 overflow-hidden rounded-xl border px-2 py-2.5 text-center transition-colors',
                            active
                              ? 'border-[color-mix(in_srgb,var(--accent-color)_55%,var(--border-color))] bg-[var(--accent-soft)]'
                              : 'border-[var(--border-color)] hover:bg-[var(--bg-warm)]',
                          ].join(' ')}
                        >
                          <span
                            className={[
                              'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2',
                              active
                                ? 'border-[var(--accent-color)]'
                                : 'border-black/10 dark:border-white/20',
                            ].join(' ')}
                            style={{ backgroundColor: swatch }}
                            aria-hidden
                          >
                            {active && (
                              <Check
                                size={14}
                                strokeWidth={2.5}
                                className={
                                  isDark
                                    ? 'text-white drop-shadow'
                                    : 'text-zinc-800 drop-shadow-sm'
                                }
                              />
                            )}
                          </span>
                          <span
                            className={[
                              'w-full truncate text-[12px] font-medium leading-tight whitespace-nowrap',
                              active ? 'text-ink' : 'text-muted',
                            ].join(' ')}
                          >
                            {label}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </section>
              )}

              {typeof onAccentChange === 'function' && (
                <section className="space-y-2">
                  <h3 className={sectionTitleClass}>
                    {t('appearance.accent')}
                  </h3>
                  <div className="grid grid-cols-4 gap-2">
                    {ACCENTS.map((item) => {
                      const active = accent === item.id
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onAccentChange(item.id)}
                          aria-label={t(`appearance.accent.${item.id}`)}
                          title={t(`appearance.accent.${item.id}`)}
                          aria-pressed={active}
                          className={[
                            'accent-swatch touch-target mx-auto h-11 w-11 cursor-pointer rounded-full border-2 transition-transform duration-150',
                            active
                              ? 'scale-110 border-white/80'
                              : 'border-transparent opacity-90 hover:opacity-100',
                          ].join(' ')}
                          style={{
                            backgroundColor: item.swatch,
                            boxShadow: active
                              ? `0 0 0 3px color-mix(in srgb, ${item.swatch} 45%, transparent)`
                              : undefined,
                          }}
                        />
                      )
                    })}
                  </div>
                </section>
              )}
            </div>
          )}
          </div>
          </PullToRefresh>
        </div>
      </div>
      {panel === 'deleted' && (
        <div
          ref={pageRef}
          className="profile-ios-page profile-ios-sheet absolute inset-0 z-10 flex flex-col overscroll-none"
        >
          <div className="mx-auto flex h-full min-h-0 w-full max-w-md flex-col overflow-hidden overscroll-contain px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
            <div className="flex items-start justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => slideAwayRef.current()}
                className="flex items-center gap-0.5 text-[10px] uppercase tracking-[0.16em] text-muted dark:text-zinc-400"
              >
                <ChevronLeft size={14} />
                {t('profile.title')}
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('profile.close')}
                className="btn-danger-hover p-2 rounded-xl text-muted"
              >
                <X size={18} />
              </button>
            </div>
            <div
              ref={deletedScrollRef}
              className="relative mt-5 min-h-0 w-full min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain touch-pan-y profile-scroll"
            >
              <PullToRefresh
                scrollRef={deletedScrollRef}
                onRefresh={() => loadProfile({ soft: true })}
              >
                <div className="w-full min-w-0 space-y-5 pb-1">
                  <h2 className="font-display text-3xl font-semibold leading-tight text-ink dark:text-zinc-50">
                    {t('trash.title')}
                  </h2>
                  <RecentlyDeletedList
                    items={deletedItems}
                    onRestore={onRestoreDeleted}
                    onForget={onForgetDeleted}
                  />
                </div>
              </PullToRefresh>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}
