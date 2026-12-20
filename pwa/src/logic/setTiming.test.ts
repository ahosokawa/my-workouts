import { describe, expect, it } from 'vitest'
import type { SetLog } from '../types'
import { attachMeasuredTiming, cancelTimedSet, completeTimedSet, emptySetTiming, prescribedRestFields,
  startTimedSet, undoTimedSet } from './setTiming'
import { normalizePersistedData } from './persistedData'

const base = Date.parse('2026-12-20T12:00:00Z')
const at = (seconds: number) => base + seconds * 1000
const row = (key: string, exerciseName = 'Squat', isWarmup = false, isCompleted = true) => ({
  key, log: { exerciseName, isMainLift: true, setIndex: 0, weight: 100, targetReps: 5,
    actualReps: isCompleted ? 5 : null, isAMRAP: false, isCompleted, isWarmup,
    completedAt: isCompleted ? new Date(at(999)).toISOString() : null } satisfies Omit<SetLog, 'id' | 'sessionId'>,
})

describe('set timing', () => {
  it('uses measured execution order, not plan order, and separates rest and set time', () => {
    let state = startTimedSet(emptySetTiming(), at(0))
    state = completeTimedSet(state, 'w', at(20), 180)
    state = startTimedSet(state, at(110))
    state = completeTimedSet(state, 'b', at(145), 180)
    state = startTimedSet(state, at(265))
    state = completeTimedSet(state, 'a', at(300), 180)
    state = startTimedSet(state, at(340))
    state = completeTimedSet(state, 'c', at(370), 180)
    const [a, skipped, b, w, c] = attachMeasuredTiming(state, [
      row('a'), row('skipped', 'Squat', false, false), row('b'), row('w', 'Squat', true), row('c', 'Row'),
    ])
    expect(w).toMatchObject({ setSequence: 1, actualSetDurationSec: 20, setStartedAt: new Date(at(0)).toISOString() })
    expect(w.actualRestBeforeSec).toBeUndefined()
    expect(b).toMatchObject({ setSequence: 2, actualRestBeforeSec: 90, setToSetIntervalSec: 125, actualSetDurationSec: 35,
      restBeforeType: 'same_exercise', restBeforeWasWarmup: true, restBeforeSetSequence: 1, restTimerTargetSec: 180 })
    expect(a).toMatchObject({ setSequence: 3, actualRestBeforeSec: 120, restBeforeWasWarmup: false })
    expect(c).toMatchObject({ setSequence: 4, actualRestBeforeSec: 40, restBeforeType: 'exercise_transition' })
    expect(skipped.setCompletedAt).toBeUndefined()
    expect(skipped.setToSetIntervalSec).toBeUndefined()
    expect(w.setToSetIntervalSec).toBeUndefined()
  })

  it('survives serialization, background time and a second reload during the set', () => {
    const original = completeTimedSet(emptySetTiming(), 'a', at(5), 120)
    const afterRestReload = normalizePersistedData({ activeWorkout: {
      isActive: true, setTiming: JSON.parse(JSON.stringify(original)),
    } }).activeWorkout.setTiming
    const running = startTimedSet(afterRestReload, at(305))
    const afterStartReload = JSON.parse(JSON.stringify(running))
    const done = completeTimedSet(afterStartReload, 'b', at(345))
    const [a, b] = attachMeasuredTiming(done, [row('a'), row('b')])
    expect(a.setStartedAt).toBeUndefined()
    expect(a.setCompletedAt).toBe(new Date(at(5)).toISOString())
    expect(b).toMatchObject({ setToSetIntervalSec: 340, actualRestBeforeSec: 300, actualSetDurationSec: 40, restTimerTargetSec: 120 })
  })

  it('does not synthesize timing for legacy in-flight or skipped starts', () => {
    const state = normalizePersistedData({ activeWorkout: { isActive: true, lastSetTime: at(0), completedMain: [0] } }).activeWorkout.setTiming
    const next = completeTimedSet(startTimedSet(state, at(90)), 'b', at(100))
    const [a, b] = attachMeasuredTiming(next, [row('a'), row('b')])
    expect(a.setCompletedAt).toBeUndefined()
    expect(b.actualRestBeforeSec).toBeUndefined()
    expect(b.setToSetIntervalSec).toBeUndefined()
    expect(b.setCompletedAt).toBe(new Date(at(100)).toISOString())
  })

  it('drops rest linked to undone, re-completed or unsaved predecessors', () => {
    let state = completeTimedSet(emptySetTiming(), 'a', at(0))
    state = completeTimedSet(startTimedSet(state, at(90)), 'b', at(110))
    const [, bBefore] = attachMeasuredTiming(state, [row('a', 'Squat', false, false), row('b')])
    expect(bBefore.actualRestBeforeSec).toBeUndefined()
    expect(bBefore.setToSetIntervalSec).toBeUndefined()
    state = undoTimedSet(state, 'a')
    state = completeTimedSet(state, 'a', at(200))
    const [a, b] = attachMeasuredTiming(state, [row('a'), row('b')])
    expect(a.setSequence).toBe(3)
    expect(b.actualRestBeforeSec).toBeUndefined()
    expect(b.setToSetIntervalSec).toBeUndefined()
    expect(b.actualSetDurationSec).toBe(20)
  })

  it('cancels an optional start without losing automatic interval timing; permits new measurements afterward', () => {
    let state = completeTimedSet(emptySetTiming(), 'a', at(0))
    state = startTimedSet(state, at(60))
    expect(startTimedSet(state, at(70))).toBe(state)
    state = cancelTimedSet(state)
    state = completeTimedSet(state, 'c', at(150))
    state = completeTimedSet(startTimedSet(state, at(210)), 'd', at(230))
    const [, b, c, d] = attachMeasuredTiming(state, [row('a'), row('b', 'Squat', false, false), row('c'), row('d')])
    expect(b.setStartedAt).toBeUndefined()
    expect(c.actualRestBeforeSec).toBeUndefined()
    expect(c.setToSetIntervalSec).toBe(150)
    expect(c.restBeforeType).toBe('same_exercise')
    expect(d.actualRestBeforeSec).toBe(60)
  })

  it('keeps completion timestamp idempotent and measures zero rest', () => {
    const ended = completeTimedSet(startTimedSet(emptySetTiming(), at(0)), 'a', at(15))
    expect(completeTimedSet(ended, 'a', at(60))).toBe(ended)
    const state = completeTimedSet(startTimedSet(ended, at(15)), 'b', at(40))
    const [a, b] = attachMeasuredTiming(state, [row('a'), row('b')])
    expect(a.actualSetDurationSec).toBe(15)
    expect(b.actualRestBeforeSec).toBe(0)
    expect(b.setToSetIntervalSec).toBe(25)
  })

  it('does not infer a negative interval when the device clock moves backward', () => {
    const previous = completeTimedSet(emptySetTiming(), 'a', at(90))
    const state = completeTimedSet(startTimedSet(previous, at(50)), 'b', at(60))
    const [, b] = attachMeasuredTiming(state, [row('a'), row('b')])
    expect(b.actualRestBeforeSec).toBeUndefined()
    const backwards = completeTimedSet(startTimedSet(previous, at(120)), 'c', at(100))
    expect(attachMeasuredTiming(backwards, [row('c')])[0].actualSetDurationSec).toBeUndefined()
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

  it('does not misattribute a legacy keyed start to a different row', () => {
    let state = completeTimedSet(emptySetTiming(), 'a', at(10))
    state = { ...state, running: { key: 'b', startedAt: at(110), previousSequence: 1 } }
    state = completeTimedSet(state, 'c', at(145))
    const [, c] = attachMeasuredTiming(state, [row('a'), row('c')])
    expect(c.setToSetIntervalSec).toBe(135)
    expect(c.actualRestBeforeSec).toBeUndefined()
    expect(c.setStartedAt).toBeUndefined()
  })

  it('keeps fixed and ranged prescriptions separate from timer reminders', () => {
    expect(prescribedRestFields('Rest 2 min.')).toEqual({ prescribedRestSec: 120 })
    expect(prescribedRestFields('Rest 2–3 min.')).toEqual({ prescribedRestMinSec: 120, prescribedRestMaxSec: 180 })
    expect(prescribedRestFields('Rest 60–90 sec.')).toEqual({ prescribedRestMinSec: 60, prescribedRestMaxSec: 90 })
    expect(prescribedRestFields('Rest as needed.')).toEqual({})
    expect(prescribedRestFields()).toEqual({})
  })
})
