import type { SetLog } from '../types'

/** Keys refer to the pinned session prescription, not the order of execution. */
export const mainTimingKey = (index: number) => `main:${index}`
export const accessoryTimingKey = (key: string) => `accessory:${key}`
export const warmupTimingKey = (key: string) => `warmup:${key}`

interface StartedSet {
  key?: string // legacy in-progress row-specific timing; new starts bind to the next completion
  startedAt: number
  previousSequence?: number
  restTimerTargetSec?: number
}

interface CompletedSet extends Omit<StartedSet, 'key' | 'startedAt'> {
  startedAt?: number
  completedAt: number
  sequence: number
  reminderSec?: number
}

export interface SetTimingState {
  completed: Record<string, CompletedSet>
  running: StartedSet | null
  anchorKey: string | null
  nextSequence: number
}

export function emptySetTiming(): SetTimingState {
  return { completed: {}, running: null, anchorKey: null, nextSequence: 1 }
}

export function startTimedSet(state: SetTimingState, now: number): SetTimingState {
  if (state.running) return state
  const previous = state.anchorKey ? state.completed[state.anchorKey] : undefined
  return { ...state, running: {
    startedAt: now,
    ...(previous && previous.completedAt <= now ? {
      previousSequence: previous.sequence, restTimerTargetSec: previous.reminderSec,
    } : {}),
  } }
}

export function completeTimedSet(state: SetTimingState, key: string, now: number, reminderSec?: number): SetTimingState {
  if (state.completed[key]) return state
  const previous = state.anchorKey ? state.completed[state.anchorKey] : undefined
  // New optional starts belong to whichever set is marked complete next.
  // Honor a legacy row-specific start only for its original row.
  const running = state.running && (state.running.key == null || state.running.key === key)
    && state.running.startedAt <= now ? state.running : undefined
  const completed: CompletedSet = {
    completedAt: now, sequence: state.nextSequence, reminderSec,
    ...(previous && previous.completedAt <= now ? {
      previousSequence: previous.sequence, restTimerTargetSec: previous.reminderSec,
    } : {}),
    ...(running ? { startedAt: running.startedAt } : {}),
  }
  return { completed: { ...state.completed, [key]: completed }, running: null,
    anchorKey: key, nextSequence: state.nextSequence + 1 }
}

/** Cancel only the optional start measurement. The completion-to-completion
 * interval remains valid as elapsed time, even if it includes an abandoned attempt. */
export function cancelTimedSet(state: SetTimingState): SetTimingState {
  return { ...state, running: null }
}

export function undoTimedSet(state: SetTimingState, key: string): SetTimingState {
  const completed = { ...state.completed }
  delete completed[key]
  return { ...state, completed, anchorKey: state.anchorKey === key ? null : state.anchorKey }
}

type Log = Omit<SetLog, 'id' | 'sessionId'>
type TimingFields = Partial<Log>

const seconds = (from: number, to: number) => Math.floor((to - from) / 1000)

/** Resolve real execution order, not planned order. Only use predecessors that
 * still correspond to a valid completed row when the session is saved. */
export function measuredTimingFields(state: SetTimingState, key: string, log: Log,
  logsBySequence: Map<number, { log: Log; completedAt: number }>): TimingFields {
  const timing = state.completed[key]
  if (!log.isCompleted || !timing) return {}
  const fields: TimingFields = {
    setCompletedAt: new Date(timing.completedAt).toISOString(),
    setSequence: timing.sequence,
  }
  if (timing.startedAt != null && timing.startedAt <= timing.completedAt) {
    fields.setStartedAt = new Date(timing.startedAt).toISOString()
    fields.actualSetDurationSec = seconds(timing.startedAt, timing.completedAt)
  }
  const previous = timing.previousSequence == null ? undefined : logsBySequence.get(timing.previousSequence)
  if (!previous || previous.completedAt > timing.completedAt) return fields
  fields.setToSetIntervalSec = seconds(previous.completedAt, timing.completedAt)
  if (timing.startedAt != null && previous.completedAt <= timing.startedAt && timing.startedAt <= timing.completedAt) {
    fields.actualRestBeforeSec = seconds(previous.completedAt, timing.startedAt)
  }
  fields.restBeforeType = previous.log.exerciseName.trim().toLowerCase() === log.exerciseName.trim().toLowerCase()
    ? 'same_exercise' : 'exercise_transition'
  fields.restBeforeSetSequence = timing.previousSequence
  fields.restBeforeWasWarmup = !!previous.log.isWarmup
  fields.restTimerTargetSec = timing.restTimerTargetSec
  return fields
}

export function attachMeasuredTiming(state: SetTimingState, rows: { key: string; log: Log }[]): Log[] {
  const bySequence = new Map<number, { log: Log; completedAt: number }>()
  for (const { key, log } of rows) {
    const timing = state.completed[key]
    if (log.isCompleted && timing) bySequence.set(timing.sequence, { log, completedAt: timing.completedAt })
  }
  return rows.map(({ key, log }) => ({ ...log, ...measuredTimingFields(state, key, log, bySequence) }))
}

/** Extract only explicit, unambiguous working-set guidance from the existing
 * prescription notes. Preserve ranges rather than inventing a single target. */
export function prescribedRestFields(notes?: string): TimingFields {
  const match = notes?.match(/\brest\s+(\d+(?:\.\d+)?)(?:\s*[-–—]\s*(\d+(?:\.\d+)?))?\s*(seconds?|secs?|minutes?|mins?)\b/i)
  if (!match) return {}
  const factor = /^m/i.test(match[3]) ? 60 : 1
  const min = Math.round(Number(match[1]) * factor)
  const max = match[2] == null ? min : Math.round(Number(match[2]) * factor)
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min <= 0 || max < min) return {}
  return min === max ? { prescribedRestSec: min } : { prescribedRestMinSec: min, prescribedRestMaxSec: max }
}

/** Unmarking a historical row invalidates its measurement and any dependent
 * interval. Re-marking it later cannot recover a physical timestamp. */
export function clearRestBefore(log: SetLog): SetLog {
  const next = { ...log }
  delete next.actualRestBeforeSec
  delete next.setToSetIntervalSec
  delete next.restBeforeType
  delete next.restBeforeSetSequence
  delete next.restBeforeWasWarmup
  delete next.restTimerTargetSec
  return next
}

export function clearMeasuredTiming(log: SetLog): SetLog {
  const next = clearRestBefore(log)
  delete next.setStartedAt
  delete next.setCompletedAt
  delete next.setSequence
  delete next.actualSetDurationSec
  return next
}
