import { isTopSetLog, toDisplayWeight, type SetLog, type Units, type WorkoutSession } from '../types'
import { programLabel } from './programs'
import { getVariantConfig } from './variants'
import { sessionWeekLabel } from './deload'

export function setLabel(log: SetLog) {
  if (log.isWarmup) return `Warm-up ${log.setIndex + (log.isMainLift ? 1 : 4)}`
  if (log.isAMRAP) return isTopSetLog(log) ? 'Top set' : 'AMRAP'
  return `Set ${log.setIndex + 1}`
}

export function displayWeight(log: SetLog, units: Units) {
  return Number(toDisplayWeight(log.weight, units).toFixed(3))
}

// Legacy straight sets saved the entered count in targetReps. AMRAPs always need a separate result.
function reps(log: SetLog) {
  return log.actualReps ?? (log.isAMRAP ? null : log.targetReps)
}

export function result(log: SetLog, units: Units) {
  if (!log.isCompleted) return 'Skipped'
  return `${displayWeight(log, units)} ${units} · ${reps(log) ?? 'Unknown'} reps`
}

export function target(log: SetLog, units: Units = 'lbs') {
  if (log.plannedWeight !== undefined) {
    const range = log.repRangeMin != null && log.repRangeMax != null
      ? `${log.repRangeMin}–${log.repRangeMax}` : ''
    if (log.isCompleted && !log.isAMRAP && log.actualReps === log.targetReps &&
        (log.plannedWeight == null || log.weight === log.plannedWeight)) return
    const load = log.plannedWeight == null ? '' : `${displayWeight({...log, weight: log.plannedWeight}, units)} ${units} × `
    const goal = log.isAMRAP ? range || `${log.targetReps}+` : `${log.targetReps}${range ? ` (${range})` : ''}`
    return `Planned ${load}${goal} reps`
  }
  if (!log.isCompleted) return
  const count = reps(log)
  if (log.repRangeMin != null && log.repRangeMax != null) {
    if (count == null || count < log.repRangeMin || count > log.repRangeMax)
      return `Target ${log.repRangeMin}–${log.repRangeMax} reps`
  } else if (log.isAMRAP && count !== log.targetReps) {
    return `Target ${log.targetReps}${log.isAMRAP && !isTopSetLog(log) ? '+' : ''} reps`
  }
}

// Most save paths omit programType. Describe the recorded set style without
// guessing which program produced it.
export function workoutType(s: WorkoutSession, logs: SetLog[]) {
  const top = logs.find(l => l.isMainLift && l.isAMRAP)
  const style = top ? setLabel(top) : undefined
  const program = s.programType ? programLabel(s.programType) : style ?? 'Program unrecorded'
  const variant = getVariantConfig(s.variant ?? 'fsl').shortLabel
  return [program, variant, s.week === 0 && sessionWeekLabel(s)].filter(Boolean).join(' · ')
}

type Pair = [SetLog[], SetLog[]]

export function matchSets(older: SetLog[], newer: SetLog[]) {
  const groups = new Map<string, Map<string, Pair>>()
  for (const [side, logs] of [older, newer].entries()) {
    for (const log of logs) {
      const exercise = `${log.isMainLift ? 'Main' : 'Accessory'} · ${log.exerciseName}`
      const sets = groups.get(exercise) ?? new Map<string, Pair>()
      const key = `${log.setIndex}/${setLabel(log)}`
      const pair = sets.get(key) ?? [[], []] as Pair
      pair[side].push(log)
      sets.set(key, pair)
      groups.set(exercise, sets)
    }
  }
  return [...groups].map(([exercise, sets]) => ({
    exercise, rows: [...sets.entries()].sort(([a], [b]) => parseInt(a) - parseInt(b)),
  }))
}

export function change([[a, ...moreA], [b, ...moreB]]: Pair, units: Units, sameType: boolean) {
  if (!a || !b) return
  if (moreA.length || moreB.length) return 'Duplicate set'
  if (a.exerciseId !== b.exerciseId || a.weightType !== b.weightType) return 'Exercise details differ'
  const before = reps(a), after = reps(b)
  if (!sameType || !a.isCompleted || !b.isCompleted || before == null || after == null) return
  const weight = Number((displayWeight(b, units) - displayWeight(a, units)).toFixed(3))
  const signed = (n: number) => n > 0 ? `+${n}` : String(n)
  return [weight && `${signed(weight)} ${units}`, after !== before && `${signed(after - before)} rep${Math.abs(after - before) === 1 ? "" : "s"}`]
    .filter(Boolean).join(' · ') || 'Unchanged'
}
