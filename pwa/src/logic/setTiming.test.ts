import { describe, expect, it } from 'vitest'
import type { SetLog } from '../types'
import { attachMeasuredTiming, completeTimedSet, emptySetTiming, prescribedRestFields,
  undoTimedSet } from './setTiming'
import { normalizePersistedData } from './persistedData'

const base = Date.parse('2026-12-20T12:00:00Z')
const at = (seconds: number) => base + seconds * 1000
const row = (key: string, exerciseName = 'Squat', isWarmup = false, isCompleted = true) => ({
  key, log: { exerciseName, isMainLift: true, setIndex: 0, weight: 100, targetReps: 5,
    actualReps: isCompleted ? 5 : null, isAMRAP: false, isCompleted, isWarmup,
    completedAt: isCompleted ? new Date(at(999)).toISOString() : null } satisfies Omit<SetLog, 'id' | 'sessionId'>,
})

describe('set timing', () => {
  it('resumes a legacy workout with completed measurements intact and the rest clock running', () => {
    const original = {
      isActive: true, lastSetTime: at(145), showRestTimer: false,
      setTiming: {
        completed: {
          a: { completedAt: at(20), sequence: 1 },
          b: { startedAt: at(110), completedAt: at(145), sequence: 2, previousSequence: 1, reminderSec: 120 },
        },
        anchorKey: 'b', nextSequence: 3, running: { startedAt: at(205), previousSequence: 2 },
      },
    }
    const resumed = normalizePersistedData({ activeWorkout: original }).activeWorkout
    expect(resumed.showRestTimer).toBe(true)
    expect(resumed.lastSetTime).toBe(at(145))
    expect(resumed.setTiming).not.toHaveProperty('running')
    expect(original.setTiming.running.startedAt).toBe(at(205))
    const done = completeTimedSet(resumed.setTiming, 'c', at(345))
    const [, b, c] = attachMeasuredTiming(done, [row('a'), row('b'), row('c')])
    expect(b).toMatchObject({ setStartedAt: new Date(at(110)).toISOString(),
      actualRestBeforeSec: 90, setToSetIntervalSec: 125, actualSetDurationSec: 35 })
    expect(c).toMatchObject({ setSequence: 3, setToSetIntervalSec: 200, restTimerTargetSec: 120 })
    expect(c.setStartedAt).toBeUndefined()
    expect(c.actualRestBeforeSec).toBeUndefined()
    expect(c.actualSetDurationSec).toBeUndefined()
  })

  it('does not synthesize timing for legacy or skipped sets', () => {
    const state = normalizePersistedData({ activeWorkout: { isActive: true, lastSetTime: at(0), completedMain: [0] } }).activeWorkout.setTiming
    const next = completeTimedSet(state, 'b', at(100))
    const [a, b, skipped] = attachMeasuredTiming(next, [row('a'), row('b'), row('skipped', 'Squat', false, false)])
    expect(skipped.setCompletedAt).toBeUndefined()
    expect(a.setCompletedAt).toBeUndefined()
    expect(b.actualRestBeforeSec).toBeUndefined()
    expect(b.setToSetIntervalSec).toBeUndefined()
    expect(b.setCompletedAt).toBe(new Date(at(100)).toISOString())
  })

  it('drops rest linked to undone, re-completed or unsaved predecessors', () => {
    let state = completeTimedSet(emptySetTiming(), 'a', at(0))
    state = completeTimedSet(state, 'b', at(110))
    const [, bBefore] = attachMeasuredTiming(state, [row('a', 'Squat', false, false), row('b')])
    expect(bBefore.actualRestBeforeSec).toBeUndefined()
    expect(bBefore.setToSetIntervalSec).toBeUndefined()
    state = undoTimedSet(state, 'a')
    state = completeTimedSet(state, 'a', at(200))
    const [a, b] = attachMeasuredTiming(state, [row('a'), row('b')])
    expect(a.setSequence).toBe(3)
    expect(b.actualRestBeforeSec).toBeUndefined()
    expect(b.setToSetIntervalSec).toBeUndefined()
    expect(b.setCompletedAt).toBe(new Date(at(110)).toISOString())
  })

  it('keeps completion timestamps idempotent and records zero-length intervals', () => {
    const ended = completeTimedSet(emptySetTiming(), 'a', at(15))
    expect(completeTimedSet(ended, 'a', at(60))).toBe(ended)
    const state = completeTimedSet(ended, 'b', at(15))
    const [a, b] = attachMeasuredTiming(state, [row('a'), row('b')])
    expect(a.setCompletedAt).toBe(new Date(at(15)).toISOString())
    expect(b.setToSetIntervalSec).toBe(0)
    expect(b.actualRestBeforeSec).toBeUndefined()
  })

  it('does not infer a negative interval when the device clock moves backward', () => {
    const previous = completeTimedSet(emptySetTiming(), 'a', at(90))
    const state = completeTimedSet(previous, 'b', at(60))
    const [, b] = attachMeasuredTiming(state, [row('a'), row('b')])
    expect(b.setToSetIntervalSec).toBeUndefined()
  })

  it('collects completion intervals with zero start taps across reordering and reloads', () => {
    let state = completeTimedSet(emptySetTiming(), 'a', at(10), 180)
    state = JSON.parse(JSON.stringify(state))
    state = completeTimedSet(state, 'c', at(225), 180)
    state = completeTimedSet(state, 'b', at(360))
    const [a, b, c] = attachMeasuredTiming(state, [row('a', 'Squat', true), row('b', 'Row'), row('c')])
    expect(a.setToSetIntervalSec).toBeUndefined()
    expect(c).toMatchObject({ setSequence: 2, setToSetIntervalSec: 215,
      restBeforeType: 'same_exercise', restBeforeSetSequence: 1, restBeforeWasWarmup: true, restTimerTargetSec: 180 })
    expect(b).toMatchObject({ setSequence: 3, setToSetIntervalSec: 135,
      restBeforeType: 'exercise_transition', restBeforeSetSequence: 2, restBeforeWasWarmup: false })
    expect(c.actualRestBeforeSec).toBeUndefined()
    expect(c.setStartedAt).toBeUndefined()
    expect(b.actualSetDurationSec).toBeUndefined()
  })

  it('keeps fixed and ranged prescriptions separate from timer reminders', () => {
    expect(prescribedRestFields('Rest 2 min.')).toEqual({ prescribedRestSec: 120 })
    expect(prescribedRestFields('Rest 2–3 min.')).toEqual({ prescribedRestMinSec: 120, prescribedRestMaxSec: 180 })
    expect(prescribedRestFields('Rest 60–90 sec.')).toEqual({ prescribedRestMinSec: 60, prescribedRestMaxSec: 90 })
    expect(prescribedRestFields('Rest as needed.')).toEqual({})
    expect(prescribedRestFields()).toEqual({})
  })
})
