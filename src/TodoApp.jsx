import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App } from '@capacitor/app'
import { Header } from './components/Header'
import { PeriodTabs } from './components/PeriodTabs'
import { TodoList } from './components/TodoList'
import { HabitTracker } from './components/HabitTracker'
import { Calendar } from './components/Calendar'
import { useTheme } from './hooks/useTheme'
import { useTodos } from './hooks/useTodos'
import { useHabits } from './hooks/useHabits'
import { useLocale } from './i18n/LocaleContext'
import { toDateKey, shiftWeek, shiftMonthKey, shiftYearKey, addDays } from './utils/dates'
import { celebrateDayComplete } from './utils/celebrate'
import { PULL_REFRESH_EVENT } from './utils/appearance'
import { isNetworkError } from './utils/authErrors'
import { isIosNative } from './utils/platform'
import {
  cancelTodoReminder,
  clearReminderTime,
  getReminder,
  setReminder,
  syncTodoReminder,
} from './lib/goalReminders.ios'
import {
  dropPending,
  forgetDeleted,
  listDeleted,
  listPending,
  rememberDeleted,
  savePending,
  UNDO_MS,
} from './lib/recentlyDeleted'
import { pickTodayGoals, syncCalendarWidget } from './lib/calendarWidget.ios'

const Pomodoro = lazy(() =>
  import('./components/Pomodoro').then((m) => ({ default: m.Pomodoro })),
)
const QuickStats = lazy(() =>
  import('./components/QuickStats').then((m) => ({ default: m.QuickStats })),
)

/** Основной экран приложения после успешной авторизации. */
export default function TodoApp({ user, onSignOut, onRequestPasswordReset }) {
  const { t } = useLocale()
  const {
    isDark,
    toggleTheme,
    setThemeMode,
    bgTheme,
    setBgTheme,
    accent,
    setAccent,
  } = useTheme()
  const {
    todos: allTodos,
    loading: todosLoading,
    error: todosError,
    refreshAll,
    addTodo,
    updateTodo,
    addSpentTime,
    reorderTodos,
    moveTodoToDate,
    copyTodoToDate,
    ensureHabitGoals,
    setTodoCompletionByHabit,
    toggleTodo,
    removeTodoLocal,
    removeTodosByHabitLocal,
    putTodoLocal,
    commitDeleteTodo,
    restoreTodo,
    deleteTodosByHabitRemote,
    addSubtask,
    toggleSubtask,
    deleteSubtask,
    getTodosByPeriod,
    getProgress,
    dayStatuses,
    dayGoalCounts,
    periodCounts,
    periodHasActive,
    streak,
    freezesLeft,
    completedDaysSet,
    freezeDates,
  } = useTodos(user?.id)

  const {
    habits,
    loading: habitsLoading,
    refreshHabits,
    addHabit,
    toggleHabit,
    setHabitCompletion,
    skipHabitForDate,
    unskipHabitForDate,
    removeHabitLocal,
    putHabitLocal,
    commitDeleteHabit,
    restoreHabit,
  } = useHabits(user?.id)

  const [deletedItems, setDeletedItems] = useState([])
  const [undoToast, setUndoToast] = useState(null)
  const deleteJobsRef = useRef(new Map())
  const flushedDeletesRef = useRef(false)
  const finalizeDeleteRef = useRef(async () => {})
  const deleteApiRef = useRef({})
  deleteApiRef.current = {
    removeTodoLocal,
    removeTodosByHabitLocal,
    putTodoLocal,
    commitDeleteTodo,
    restoreTodo,
    deleteTodosByHabitRemote,
    skipHabitForDate,
    unskipHabitForDate,
    removeHabitLocal,
    putHabitLocal,
    commitDeleteHabit,
    restoreHabit,
  }

  const pushWidgetSnapshot = useCallback(() => {
    if (todosLoading && allTodos.length === 0) return
    void syncCalendarWidget({
      streak,
      statuses: dayStatuses,
      goals: pickTodayGoals(allTodos),
      todos: allTodos,
      habits,
      completedDays: Array.from(completedDaysSet),
      freezeDates,
      counts: dayGoalCounts,
    })
  }, [
    todosLoading,
    streak,
    dayStatuses,
    allTodos,
    habits,
    completedDaysSet,
    freezeDates,
    dayGoalCounts,
  ])

  useEffect(() => {
    pushWidgetSnapshot()
  }, [pushWidgetSnapshot])

  useEffect(() => {
    if (!isIosNative()) return undefined
    let handle
    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) pushWidgetSnapshot()
    }).then((listener) => {
      handle = listener
    })
    return () => {
      void handle?.remove()
    }
  }, [pushWidgetSnapshot])

  useEffect(() => {
    if (!isIosNative()) return undefined
    let lastKey = toDateKey()
    const timer = window.setInterval(() => {
      const key = toDateKey()
      if (key === lastKey) return
      lastKey = key
      void ensureHabitGoals(habits, key)
      pushWidgetSnapshot()
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [habits, ensureHabitGoals, pushWidgetSnapshot])

  useEffect(() => {
    const onPullRefresh = (event) => {
      const job = Promise.all([
        refreshAll(),
        refreshHabits(),
      ])
      event.detail?.wait?.(job)
    }
    window.addEventListener(PULL_REFRESH_EVENT, onPullRefresh)
    return () => window.removeEventListener(PULL_REFRESH_EVENT, onPullRefresh)
  }, [refreshAll, refreshHabits])

  const [activePeriod, setActivePeriod] = useState('day')
  const [selectedDate, setSelectedDate] = useState(() => toDateKey())
  const [selectedWeekDate, setSelectedWeekDate] = useState(() => toDateKey())
  const [selectedMonthDate, setSelectedMonthDate] = useState(() => toDateKey())
  const [selectedYearDate, setSelectedYearDate] = useState(() => toDateKey())
  const [focusTask, setFocusTask] = useState(null)

  const periodDateKey =
    activePeriod === 'day'
      ? selectedDate
      : activePeriod === 'week'
        ? selectedWeekDate
        : activePeriod === 'month'
          ? selectedMonthDate
          : activePeriod === 'year'
            ? selectedYearDate
            : undefined

  const todos = useMemo(
    () => getTodosByPeriod(activePeriod, periodDateKey),
    [getTodosByPeriod, activePeriod, periodDateKey],
  )

  const focusOptions = useMemo(() => {
    const today = toDateKey()
    return allTodos
      .filter(
        (todo) =>
          !todo.completed && todo.period === 'day' && todo.date === today,
      )
      .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt))
  }, [allTodos])

  useEffect(() => {
    if (todosLoading) return
    void ensureHabitGoals(habits, selectedDate)
  }, [habits, selectedDate, ensureHabitGoals, todosLoading])

  useEffect(() => {
    if (!focusTask) return
    const today = toDateKey()
    const current = allTodos.find((t) => t.id === focusTask.id)
    if (
      !current ||
      current.completed ||
      current.period !== 'day' ||
      current.date !== today
    ) {
      setFocusTask(null)
      return
    }
    if (
      current.text !== focusTask.text ||
      current.priority !== focusTask.priority ||
      current.estimatedMinutes !== focusTask.estimatedMinutes
    ) {
      setFocusTask(current)
    }
  }, [allTodos, focusTask])

  const handleSelectDate = (dateKey) => {
    setSelectedDate(dateKey)
    setActivePeriod('day')
  }

  const handleProgress = (periodId) => {
    const key =
      periodId === 'day'
        ? selectedDate
        : periodId === 'week'
          ? selectedWeekDate
          : periodId === 'month'
            ? selectedMonthDate
            : periodId === 'year'
              ? selectedYearDate
              : undefined
    return getProgress(periodId, key)
  }

  const handleShiftPeriod = (delta) => {
    if (activePeriod === 'day') {
      setSelectedDate((prev) => addDays(prev, delta))
      return
    }
    if (activePeriod === 'week') {
      setSelectedWeekDate((prev) => shiftWeek(prev, delta))
      return
    }
    if (activePeriod === 'month') {
      setSelectedMonthDate((prev) => shiftMonthKey(prev, delta))
      return
    }
    if (activePeriod === 'year') {
      setSelectedYearDate((prev) => shiftYearKey(prev, delta))
    }
  }

  const handleDropOnCalendar = (todoId, dateKey, { copy = false } = {}) => {
    if (copy) void copyTodoToDate(todoId, dateKey)
    else void moveTodoToDate(todoId, dateKey)
    setSelectedDate(dateKey)
    setActivePeriod('day')
  }

  const handleAddHabit = useCallback(
    (text) => {
      const habit = addHabit(text)
      if (!habit) return
      void ensureHabitGoals([habit, ...habits], selectedDate)
    },
    [addHabit, ensureHabitGoals, habits, selectedDate],
  )

  const handleToggleHabit = useCallback(
    (id, dateKey) => {
      const habit = habits.find((h) => h.id === id)
      const nextCompleted = !Boolean(habit?.completions?.[dateKey])
      toggleHabit(id, dateKey)
      void setTodoCompletionByHabit(id, dateKey, nextCompleted)
    },
    [habits, toggleHabit, setTodoCompletionByHabit],
  )

  const reloadDeleted = useCallback(() => {
    if (!user?.id) {
      setDeletedItems([])
      return
    }
    setDeletedItems(listDeleted(user.id))
  }, [user?.id])

  useEffect(() => {
    reloadDeleted()
  }, [reloadDeleted])

  const giveReminder = useCallback((todo, cfg) => {
    if (!isIosNative() || !cfg || !todo?.id) return
    setReminder(todo.id, cfg)
    void syncTodoReminder(todo)
  }, [])

  const takeReminder = useCallback((todoId) => {
    if (!isIosNative() || !todoId) return null
    const cfg = getReminder(todoId)
    if (!cfg) return null
    clearReminderTime(todoId)
    void cancelTodoReminder(todoId)
    return cfg
  }, [])

  const finalizePending = useCallback(
    async (entry) => {
      const api = deleteApiRef.current
      if (!entry?.id) return
      if (entry.kind === 'habit') {
        const habitId = entry.habit?.id
        const todosOk = await api.deleteTodosByHabitRemote(habitId)
        const habitOk = await api.commitDeleteHabit(habitId)
        if (!todosOk || !habitOk) {
          if (entry.habit) api.putHabitLocal(entry.habit)
          for (const todo of entry.habitTodos || []) api.putTodoLocal(todo)
          if (todosOk && !habitOk) {
            for (const todo of entry.habitTodos || []) {
              await api.restoreTodo(todo)
            }
          }
          if (!todosOk && habitOk && entry.habit) {
            await api.restoreHabit(entry.habit)
          }
          dropPending(entry.id)
          return
        }
      } else if (entry.todo?.id) {
        const ok = await api.commitDeleteTodo(entry.todo.id)
        if (!ok) {
          api.putTodoLocal(entry.todo)
          giveReminder(entry.todo, entry.reminder)
          dropPending(entry.id)
          return
        }
        if (entry.habitSkip) {
          api.skipHabitForDate(entry.habitSkip.habitId, entry.habitSkip.date)
        }
      }
      if (user?.id) rememberDeleted(user.id, entry)
      dropPending(entry.id)
      reloadDeleted()
    },
    [giveReminder, reloadDeleted, user?.id],
  )

  const restoreEntryLocal = useCallback(
    (entry) => {
      const api = deleteApiRef.current
      if (entry.kind === 'habit') {
        for (const todo of entry.habitTodos || []) api.putTodoLocal(todo)
        if (entry.habit) api.putHabitLocal(entry.habit)
        for (const todo of entry.habitTodos || []) {
          giveReminder(todo, entry.reminders?.[todo.id])
        }
        return
      }
      if (entry.todo) api.putTodoLocal(entry.todo)
      giveReminder(entry.todo, entry.reminder)
    },
    [giveReminder],
  )

  const beginDelete = useCallback(
    (entry, title) => {
      savePending(entry)
      const timer = window.setTimeout(() => {
        deleteJobsRef.current.delete(entry.id)
        setUndoToast((current) => (current?.id === entry.id ? null : current))
        void finalizePending(entry)
      }, UNDO_MS)
      deleteJobsRef.current.set(entry.id, { timer, entry })
      setUndoToast({
        id: entry.id,
        title,
        text: entry.kind === 'habit' ? entry.habit?.text : entry.todo?.text,
      })
    },
    [finalizePending],
  )

  const undoLastDelete = useCallback(() => {
    if (!undoToast?.id) return
    const job = deleteJobsRef.current.get(undoToast.id)
    if (!job) return
    window.clearTimeout(job.timer)
    deleteJobsRef.current.delete(job.entry.id)
    dropPending(job.entry.id)
    restoreEntryLocal(job.entry)
    setUndoToast(null)
  }, [restoreEntryLocal, undoToast?.id])

  useEffect(() => {
    flushedDeletesRef.current = false
  }, [user?.id])

  useEffect(() => {
    if (!user?.id || todosLoading || habitsLoading || flushedDeletesRef.current) return
    flushedDeletesRef.current = true
    const pending = listPending(user.id)
    for (const entry of pending) {
      if (entry.kind === 'todo' && entry.todo?.id) removeTodoLocal(entry.todo.id)
      if (entry.kind === 'habit' && entry.habit?.id) {
        removeHabitLocal(entry.habit.id)
        removeTodosByHabitLocal(entry.habit.id)
      }
      void finalizePending(entry)
    }
  }, [
    user?.id,
    todosLoading,
    habitsLoading,
    finalizePending,
    removeTodoLocal,
    removeHabitLocal,
    removeTodosByHabitLocal,
  ])

  finalizeDeleteRef.current = finalizePending

  useEffect(() => {
    const jobs = deleteJobsRef.current
    return () => {
      for (const job of jobs.values()) {
        window.clearTimeout(job.timer)
        void finalizeDeleteRef.current(job.entry)
      }
      jobs.clear()
    }
  }, [])

  const handleDeleteHabit = useCallback(
    (id) => {
      const habit = habits.find((item) => item.id === id)
      if (!habit || !user?.id) return
      const habitTodos = allTodos.filter((todo) => todo.habitId === id)
      const reminders = {}
      for (const todo of habitTodos) {
        const cfg = takeReminder(todo.id)
        if (cfg) reminders[todo.id] = cfg
      }
      removeHabitLocal(id)
      removeTodosByHabitLocal(id)
      beginDelete(
        {
          id: `habit:${id}`,
          userId: user.id,
          kind: 'habit',
          deletedAt: Date.now(),
          habit,
          habitTodos,
          reminders,
        },
        t('trash.deletedHabit'),
      )
    },
    [
      allTodos,
      beginDelete,
      habits,
      removeHabitLocal,
      removeTodosByHabitLocal,
      t,
      takeReminder,
      user?.id,
    ],
  )

  const toggleLockRef = useRef(new Map())

  const handleToggleTodo = useCallback(
    (id) => {
      const now = Date.now()
      if (now - (toggleLockRef.current.get(id) || 0) < 450) return
      toggleLockRef.current.set(id, now)

      const todo = allTodos.find((t) => t.id === id)
      if (!todo) return
      const nextCompleted = !todo.completed

      if (nextCompleted && todo.period === 'day' && todo.date) {
        const dayTodos = allTodos.filter(
          (t) => t.period === 'day' && t.date === todo.date,
        )
        const doneBefore = dayTodos.filter((t) => t.completed).length
        const willBeFull =
          dayTodos.length > 0 && doneBefore + 1 === dayTodos.length
        if (willBeFull) celebrateDayComplete()
      }

      void toggleTodo(id)
      if (todo.habitId && todo.period === 'day') {
        setHabitCompletion(todo.habitId, todo.date, nextCompleted)
      }
      if (isIosNative()) {
        void syncTodoReminder({ ...todo, completed: nextCompleted })
      }
    },
    [allTodos, toggleTodo, setHabitCompletion],
  )

  const handleDeleteTodo = useCallback(
    (id) => {
      const todo = allTodos.find((item) => item.id === id)
      if (!todo || !user?.id) return
      const reminder = takeReminder(todo.id)
      removeTodoLocal(id)
      beginDelete(
        {
          id: todo.id,
          userId: user.id,
          kind: 'todo',
          deletedAt: Date.now(),
          todo,
          reminder,
          habitSkip:
            todo.habitId && todo.period === 'day'
              ? { habitId: todo.habitId, date: todo.date }
              : null,
        },
        t('trash.deletedGoal'),
      )
    },
    [allTodos, beginDelete, removeTodoLocal, t, takeReminder, user?.id],
  )

  const handleRestoreDeleted = useCallback(
    async (entry) => {
      if (!entry || !user?.id) return
      let ok = false
      if (entry.kind === 'habit') {
        for (const todo of entry.habitTodos || []) putTodoLocal(todo)
        ok = await restoreHabit(entry.habit)
        if (ok) {
          for (const todo of entry.habitTodos || []) {
            const todoOk = await restoreTodo(todo)
            if (!todoOk) ok = false
            else giveReminder(todo, entry.reminders?.[todo.id])
          }
        }
      } else if (entry.todo) {
        ok = await restoreTodo(entry.todo)
        if (ok && entry.habitSkip) {
          unskipHabitForDate(entry.habitSkip.habitId, entry.habitSkip.date)
        }
        if (ok) giveReminder(entry.todo, entry.reminder)
      }
      if (!ok) return
      forgetDeleted(user.id, entry.id)
      reloadDeleted()
    },
    [
      giveReminder,
      putTodoLocal,
      reloadDeleted,
      restoreHabit,
      restoreTodo,
      unskipHabitForDate,
      user?.id,
    ],
  )

  const handleForgetDeleted = useCallback(
    (id) => {
      if (!user?.id) return
      forgetDeleted(user.id, id)
      reloadDeleted()
    },
    [reloadDeleted, user?.id],
  )

  return (
    <div className="min-h-screen text-ink dark:text-zinc-50">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 sm:py-12 pb-28 app-shell">
        <Header
          isDark={isDark}
          onToggleTheme={toggleTheme}
          onModeChange={setThemeMode}
          bgTheme={bgTheme}
          accent={accent}
          onBgThemeChange={setBgTheme}
          onAccentChange={setAccent}
          user={user}
          userEmail={user?.email}
          onSignOut={onSignOut}
          onRequestPasswordReset={onRequestPasswordReset}
          deletedItems={deletedItems}
          onRestoreDeleted={handleRestoreDeleted}
          onForgetDeleted={handleForgetDeleted}
        />

        {todosError && (
          <p
            className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
            role="alert"
          >
            {isNetworkError(todosError) ? t('auth.networkError') : todosError}
          </p>
        )}

        {todosLoading ? (
          <p className="mt-10 text-sm text-muted dark:text-zinc-400">
            {t('auth.loadingTodos')}
          </p>
        ) : (
          <div className="mt-8 grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 lg:gap-8 lg:items-start">
            <main className="space-y-4 min-w-0">
              <PeriodTabs
                active={activePeriod}
                onChange={setActivePeriod}
                getProgress={handleProgress}
                periodCounts={periodCounts}
                periodHasActive={periodHasActive}
              />

              <TodoList
                period={activePeriod}
                todos={todos}
                selectedDate={selectedDate}
                periodAnchorDate={periodDateKey}
                onShiftPeriod={handleShiftPeriod}
                onAdd={addTodo}
                onUpdate={updateTodo}
                onToggle={handleToggleTodo}
                onDelete={handleDeleteTodo}
                onAddSubtask={addSubtask}
                onToggleSubtask={toggleSubtask}
                onDeleteSubtask={deleteSubtask}
                onFocus={setFocusTask}
                onReorder={reorderTodos}
              />

              <Suspense fallback={null}>
                <QuickStats
                  getTodosByPeriod={getTodosByPeriod}
                  periodCounts={periodCounts}
                  streak={streak}
                  selectedDate={selectedDate}
                  selectedWeekDate={selectedWeekDate}
                  selectedMonthDate={selectedMonthDate}
                  selectedYearDate={selectedYearDate}
                />
              </Suspense>

              <HabitTracker
                habits={habits}
                selectedDate={selectedDate}
                onAdd={handleAddHabit}
                onToggle={handleToggleHabit}
                onDelete={handleDeleteHabit}
              />
            </main>

            <div className="lg:sticky lg:top-8">
              <Calendar
                dayStatuses={dayStatuses}
                dayGoalCounts={dayGoalCounts}
                streak={streak}
                freezesLeft={freezesLeft}
                selectedDate={selectedDate}
                onSelectDate={handleSelectDate}
                onDropTodo={handleDropOnCalendar}
              />
            </div>
          </div>
        )}
      </div>

      <Suspense fallback={null}>
        <Pomodoro
          focusTask={focusTask}
          focusOptions={focusOptions}
          onSelectFocus={setFocusTask}
          onClearFocus={() => setFocusTask(null)}
          onTrackFocusTime={addSpentTime}
        />
      </Suspense>

      {undoToast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[90] flex justify-center px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div
            className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-main)] px-4 py-3 shadow-[0_12px_40px_rgba(0,0,0,0.18)]"
            role="status"
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink dark:text-zinc-50">{undoToast.title}</p>
              {undoToast.text && (
                <p className="truncate text-xs text-muted dark:text-zinc-400">{undoToast.text}</p>
              )}
            </div>
            <button
              type="button"
              onClick={undoLastDelete}
              className="shrink-0 text-sm font-semibold text-[var(--accent-color)]"
            >
              {t('trash.restore')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
