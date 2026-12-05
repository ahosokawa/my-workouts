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
  expect(target(edited)).toBeUndefined()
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

test('backup retains both loads, explicit reps, skipped targets and legacy ambiguity', async () => {
  const { parseBackup, serializeBackup } = await import('./backup')
  const { emptyPersistedData } = await import('./persistedData')
  const row = { ...old, plannedWeight:185, weight:175, actualReps:3 }
  const skipped = { ...row, isCompleted:false, actualReps:null }
  const data = { ...emptyPersistedData(), setLogs:[old,row,skipped] }
  expect(parseBackup(serializeBackup(data)).setLogs).toEqual(data.setLogs)
  expect(result(row,'lbs')).toBe('175 lbs · 3 reps')
  expect(target(row)).toBe('Planned 185 lbs × 5 reps')
  expect(target({...row,weight:185,actualReps:5})).toBeUndefined()
  expect(result(skipped,'kg')).toBe('Skipped')
  expect(target(row,'kg')).toContain('83.915 kg')
})

test('a legacy result and the same explicit performance produce identical PRs and volume', async () => {
  const { bestE1RM } = await import('./personalRecords')
  const { weeklyVolume } = await import('./metrics')
  const date = new Date('2026-05-05T18:00:00Z')
  const legacy = {...old, weight:175, targetReps:3, completedAt:date.toISOString()}
  const modern = {...legacy, plannedWeight:185, targetReps:5, actualReps:3}
  const rows = [modern, {...modern, weight:300, isCompleted:false}]
  expect(bestE1RM(rows,1)).toEqual(bestE1RM([legacy],1))
  expect(bestE1RM(rows,1)).toMatchObject({weight:175,reps:3})
  expect(weeklyVolume(rows,1,date)).toEqual(weeklyVolume([legacy],1,date))
  expect(Object.values(weeklyVolume(rows,1,date)[0].volumeByGroup)).toContain(525)
})
