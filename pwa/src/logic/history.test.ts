import { expect, test } from 'vitest'
import { change, matchSets, result, target } from './history'
import type { SetLog } from '../types'

const old: SetLog = {
  id:'1', sessionId:'a', exerciseName:'Squat', isMainLift:true, setIndex:3,
  isAMRAP:false, weight:100, targetReps:5, actualReps:null, isCompleted:true, completedAt:null,
}

test('straight sets keep recorded counts and show corrections and range misses', () => {
  expect(result(old, 'kg')).toBe('45.359 kg · 5 reps')
  expect(target(old)).toBeUndefined()
  const edited = { ...old, actualReps:4 }
  expect(target(edited)).toBe('Target 5 reps')
  expect(target({ ...edited, repRangeMin:6, repRangeMax:8 })).toBe('Target 6–8 reps')
  expect(change([[old],[edited]], 'kg', true)).toBe('-1 rep')
})

test('partial, missing, and different sets never produce numeric changes', () => {
  const skipped = { ...old, isCompleted:false, actualReps:0 }
  expect(result(skipped,'lbs')).toBe('Skipped')
  expect(change([[old],[skipped]],'lbs',true)).toBeUndefined()
  expect(change([[old],[old]],'lbs',false)).toBeUndefined()
  const groups = matchSets([old], [{ ...old, exerciseName:'Front squat' }, { ...old, isAMRAP:true }])
  expect(groups).toHaveLength(2)
  expect(groups[0].rows).toHaveLength(2)
  for (const group of groups) for (const [,pair] of group.rows)
    expect(change(pair,'lbs',true)).toBeUndefined()
})
