import { accessoryInstructions } from '../logic/accessories'
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useStore } from '../store'
import { liftDisplayName, MainLift as ML, AccessoryWeightType, DeloadType as DT, ProgramType, ProgressionType, liftProgressionAmount, toDisplayWeight, toStorageLbs, displayRound, trainingMaxField } from '../types'
import type { AccessoryExercise, DeloadType, MainLift, UserProfile } from '../types'
import { prescribedSets } from '../logic/calculator'
import { getVariantConfig } from '../logic/variants'
import { isOptionalEnabled } from '../logic/persistedData'
import { hypertrophyMainSets } from '../logic/hypertrophyCalculator'
import { workingSetGuidance, nextWorkingSets, workingWeightDisplay, startingWorkingWeight, workingWarmupWeight } from '../logic/chestArms'
import { getProgram, slotForDay, mainLiftForDay, programDayChipLabel, topSetRepRange, dayLabel, programLabel, usesTopSetEngine } from '../logic/programs'
import {
  nextTopSetRpe, nextDoubleProgression, nextRepsThenLoad,
  recentMainLiftTopSets, lastAccessorySession,
} from '../logic/progression'
import { estimated1RM } from '../logic/brzycki'
import { deloadDayPlan, deloadAccessoryWeight, withoutDeload } from '../logic/deload'
import { suggestedTMFromRetest, reseedTopSetFromTM } from '../logic/tmRetest'
import { remainingDays } from '../logic/weekOrder'
import { bestE1RM as bestLiftE1RM } from '../logic/personalRecords'
import { calculateWilks } from '../logic/wilks'
import { barbellWeight } from '../logic/plates'
import PlateBreakdown from '../components/PlateBreakdown'
import RestTimer from '../components/RestTimer'
import { requestNotificationPermission } from '../notifications'
import MainSetCard from '../components/MainSetCard'
import CollapsibleSection from '../components/CollapsibleSection'
import { useElapsedTimer } from '../hooks/useElapsedTimer'
import { accessoryTimingKey, attachMeasuredTiming, cancelTimedSet, completeTimedSet, emptySetTiming,
  mainTimingKey, prescribedRestFields, startTimedSet, undoTimedSet, warmupTimingKey } from '../logic/setTiming'

const rirChoices = [0, 1, 2, 3]
const missingRirMessage = 'Choose reps in reserve to complete this set.'

export default function WorkoutView() {
  const profile = useStore((s) => s.profile)
  if (!profile) return null
  return <WorkoutViewInner profile={profile} />
}

function WorkoutViewInner({ profile }: { profile: UserProfile }) {
  const allSessions = useStore((s) => s.sessions)
  const allSetLogs = useStore((s) => s.setLogs)
  // Deload weeks are logged like any workout but never drive suggestions,
  // prefill or progression. PR/e1RM reads use the full history.
  const { sessions, setLogs } = useMemo(() => withoutDeload(allSessions, allSetLogs), [allSessions, allSetLogs])
  const saveWorkout = useStore((s) => s.saveWorkout)
  const advanceDay = useStore((s) => s.advanceDay)
  const advanceDeloadDay = useStore((s) => s.advanceDeloadDay)
  const endDeload = useStore((s) => s.endDeload)
  const updateProfile = useStore((s) => s.updateProfile)
  const addWilksEntry = useStore((s) => s.addWilksEntry)
  const aw = useStore((s) => s.activeWorkout)
  const updateAW = useStore((s) => s.updateActiveWorkout)
  const clearAW = useStore((s) => s.clearActiveWorkout)
  const selectNextWorkoutDay = useStore((s) => s.selectNextWorkoutDay)
  const customAccessories = useStore((s) => s.customAccessories)
  const customSupplemental = useStore((s) => s.customSupplemental)

  const elapsed = useElapsedTimer(aw.isActive, aw.startTime)
  const [validationMessage, setValidationMessage] = useState('')
  const [showFinishAlert, setShowFinishAlert] = useState(false)
  const finishingRef = useRef(false)
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set())
  const requireRir = profile.requireRir !== false
  const topSetRir = aw.topSetRir ?? null
  // TM-retest day: user override for the suggested new training max (display units).
  const [editedTM, setEditedTM] = useState('')
  const [showEndDeloadAlert, setShowEndDeloadAlert] = useState(false)

  const programType = (aw.isActive ? aw.programType : undefined) ?? profile.programType ?? ProgramType.FiveThreeOne
  const isChestArms = programType === ProgramType.ChestArms
  const isTopSetProgram = usesTopSetEngine(programType)
  // While a workout is in progress its day + lift are pinned (captured in
  // startSession) so a mid-session profile change — settings, cloud sync — can't
  // silently re-point it to another lift. Before a workout starts, both follow
  // the live profile so the day picker works.
  // A deload day is pinned the same way; between workouts it follows the profile.
  const deloadType: DeloadType | null = aw.isActive
    ? (aw.deloadType ?? null)
    : (profile.isDeloading ? profile.deloadType : null)
  const isDeload = deloadType !== null
  const deloadLabel = deloadType === DT.TMTest ? 'TM Test' : 'Deload'
  const deloadNoun = deloadType === DT.TMTest ? 'TM test' : 'deload'  // mid-sentence form
  const nextDay = profile.isDeloading ? profile.deloadDay : profile.currentDay
  const activeDay = aw.isActive ? (aw.day ?? nextDay) : nextDay
  const lift: MainLift | null = aw.isActive
    ? ((aw.liftRawValue ?? 0) > 0 ? (aw.liftRawValue as MainLift) : null)
    : mainLiftForDay(programType, nextDay, profile.dayOrder)
  // Week is pinned too, so a mid-session week advance (cloud sync) can't
  // re-prescribe the sets. Null snapshot = legacy in-flight workout → live.
  const activeWeek = aw.isActive ? (aw.week ?? profile.currentWeek) : profile.currentWeek

  // Hypertrophy day 4 (Pull Focus) has no top-set main lift — we render only accessories.
  // For 5/3/1, lift is always non-null; for hypertrophy day 4 we accept null.
  // The accessories list is keyed by the MainLift slot — Day 4 uses MainLift.ShoulderPress as the slot.
  const accessoriesSlot = isChestArms ? (slotForDay(getProgram(programType), activeDay, profile.dayOrder) ?? 4) : (lift ?? 4)

  const units = (aw.isActive ? aw.units : undefined) ?? profile.units ?? 'lbs'
  // Bodyweight accessories pin their main weight to the profile bodyweight; null when unset.
  const rawBw = aw.isActive && aw.bodyWeightLbs !== undefined ? aw.bodyWeightLbs : profile.bodyWeightLbs
  const bwLbs = rawBw && rawBw > 0 ? rawBw : null
  const bwDisplay = bwLbs != null ? (isChestArms ? workingWeightDisplay(bwLbs, units) : displayRound(bwLbs, units)) : null
  const liveTm = lift ? useStore.getState().getTrainingMax(lift) : 0
  const tm = aw.isActive ? (aw.tmLbs ?? liveTm) : liveTm
  const currentVariant = aw.variantPlan ?? profile.currentVariant ?? 'fsl'
  const variantConfig = getVariantConfig(currentVariant)
  const suppOverride = aw.supplementalPlan !== undefined ? aw.supplementalPlan : (!isTopSetProgram && lift) ? (customSupplemental?.[lift] ?? null) : null

  // Build the main-lift prescription. For hypertrophy with a top-set main, use the stored
  // top-set weight; the algorithm computes warmups off of it. For day 4 (no main), empty.
  const basePlan = customAccessories?.[accessoriesSlot] ?? (isChestArms ? getProgram(programType).defaultAccessories[accessoriesSlot] : [])
  // Deload/TM-test days swap in the program's deload prescription: lighter main
  // work and volume-scaled accessories.
  const deloadPlan = deloadType
    ? deloadDayPlan(getProgram(programType), deloadType, activeDay, { tmLbs: tm, dayOrder: profile.dayOrder, accessories: basePlan })
    : null
  const isRetestDay = deloadPlan?.isRetestDay ?? false

  const sets = aw.mainPlan ?? (() => {
    if (deloadPlan) return deloadPlan.mainSets
    if (!lift) return []
    if (isTopSetProgram) {
      const topSetLbs = (aw.isActive ? aw.topSetLbs : null) ?? profile.hypertrophyTopSets?.[lift]
      if (!topSetLbs || topSetLbs <= 0) return []
      const range = topSetRepRange(lift, programType)
      return hypertrophyMainSets(topSetLbs, range.min, range.max)
    }
    return prescribedSets(tm, activeWeek, currentVariant, suppOverride?.trainingMaxLbs)
  })()

  const suppShowPlates = (suppOverride?.exercise.weightType ?? AccessoryWeightType.Barbell) === AccessoryWeightType.Barbell
  const suppDisplayName = suppOverride?.exercise.name ?? (lift ? liftDisplayName(lift) : '')
  const plan = (aw.isActive ? aw.prescription : undefined) ?? deloadPlan?.accessories ?? basePlan
  const accessories = plan.filter(ex => !ex.optional || isOptionalEnabled(aw, ex.id))
  const totalAccSets = accessories.reduce((n, ex) => n + ex.sets, 0)

  const completedMain = useMemo(() => new Set(aw.completedMain), [aw.completedMain])
  const completedAccessory = useMemo(() => new Set(aw.completedAccessory), [aw.completedAccessory])

  // Split main sets into warmup+working and supplemental
  const warmupWorkingIndices = sets.map((s, i) => ({ set: s, index: i })).filter(({ set }) => !set.isSupplemental)
  const supplementalIndices = sets.map((s, i) => ({ set: s, index: i })).filter(({ set }) => set.isSupplemental)

  // Reset collapsed state when workout identity changes (e.g. after finishing a workout)
  useEffect(() => {
    setCollapsedSections(new Set())
  }, [activeDay, activeWeek, profile.cycleNumber])

  // Auto-collapse completed sections
  useEffect(() => {
    if (!aw.isActive) return
    setCollapsedSections((prev) => {
      const next = new Set(prev)

      const allWarmupWorkingDone = warmupWorkingIndices.length > 0 && warmupWorkingIndices.every(({ index }) => completedMain.has(index))
      if (allWarmupWorkingDone && !prev.has('warmup-working')) next.add('warmup-working')

      const allSuppDone = supplementalIndices.length > 0 && supplementalIndices.every(({ index }) => completedMain.has(index))
      if (allSuppDone && !prev.has('supplemental')) next.add('supplemental')

      for (const ex of accessories) {
        const sectionId = `acc-${ex.name}`
        const allDone = Array.from({ length: ex.sets }, (_, i) => `${ex.name}-${i}`).every((k) => completedAccessory.has(k))
        if (allDone && !prev.has(sectionId)) next.add(sectionId)
      }

      if (next.size !== prev.size) return next
      return prev
    })
    // Only completion events should collapse a section; edits must not re-collapse it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aw.completedMain, aw.completedAccessory, aw.isActive])

  // ---- Helpers ----

  function toggleSection(sectionId: string) {
    setCollapsedSections((prev) => {
      const next = new Set(prev)
      if (next.has(sectionId)) next.delete(sectionId)
      else next.add(sectionId)
      return next
    })
  }

  function effectiveMainWeight(index: number): number {
    const override = aw.mainWeights?.[index]
    if (override !== undefined && override !== '') {
      const n = Number(override)
      if (n > 0) return n  // override is in display units
    }
    return displayRound(sets[index].weight, units)  // prescribed lbs → display units
  }

  function effectiveMainReps(index: number): number {
    const override = aw.mainReps?.[index]
    if (override !== undefined && override !== '') {
      const n = Number(override)
      if (n > 0) return n
    }
    return sets[index].targetReps
  }

  const defaultWeight = useCallback(
    (ex: AccessoryExercise): string => {
      const isBW = ex.weightType === AccessoryWeightType.Bodyweight
      if (isChestArms) {
        // Deload lightens last session's load, never a progression bump.
        const prior = (!isDeload && nextWorkingSets(ex, activeDay, sessions, setLogs)?.weight) ||
          workingSetGuidance(ex, activeDay, sessions, setLogs).weight || startingWorkingWeight(ex, setLogs, {...profile, units}).weight
        if (isBW) return String(bwDisplay != null ? Math.max(workingWeightDisplay(prior, units), bwDisplay) : workingWeightDisplay(prior, units))
        return prior > 0 ? String(workingWeightDisplay(prior, units)) : ''
      }
      // Hypertrophy: prefer the progression algorithm's suggestion when it exists.
      if (isTopSetProgram) {
        const s = accessorySuggestion(ex)
        // Clamp bodyweight exercises to at least bodyweight — a stale total from
        // before a bodyweight change could otherwise seed below BW.
        if (s && s.weight > 0) return String(isBW && bwDisplay != null ? Math.max(s.weight, bwDisplay) : s.weight)
      }
      const last = setLogs
        .filter((l) => l.exerciseName === ex.name && !l.isMainLift && l.isCompleted && l.weight > 0)
        .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))[0]

      if (isBW) {
        if (bwDisplay != null) return String(bwDisplay)
        if (last) return String(displayRound(last.weight, units))
      }
      if ((ex.weightType === AccessoryWeightType.Standard || ex.weightType === AccessoryWeightType.Barbell) && last) {
        return String(displayRound(last.weight, units))
      }
      return ''
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setLogs, sessions, activeDay, profile, units, isTopSetProgram, isChestArms, isDeload],
  )

  const defaultReps = useCallback(
    (ex: AccessoryExercise): string => {
      if (isChestArms) return String(ex.repRangeMin ?? ex.reps)
      if (isTopSetProgram) {
        const s = accessorySuggestion(ex)
        if (s) return String(s.reps)
        if (ex.repRangeMin !== undefined) return String(ex.repRangeMin)
      }
      return String(ex.reps)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setLogs, isTopSetProgram, isChestArms],
  )

  /** Starting weight for an accessory set: the normal prefill, lightened on deload days. */
  function prefillWeight(ex: AccessoryExercise): string {
    const normal = defaultWeight(ex)
    if (!isDeload || normal === '') return normal
    const bw = ex.weightType === AccessoryWeightType.Bodyweight ? bwDisplay : null
    return String(deloadAccessoryWeight(Number(normal), units, bw))
  }

  // ---- Hypertrophy progression suggestions ----

  /** For the current main lift in hypertrophy mode, what does the algorithm
   *  suggest for next session? Used to update profile.hypertrophyTopSets on save. */
  function computeNextHypertrophyTopSet(actualReps: number, rir: number | null): { weightLbs: number; message: string } | null {
    if (!isTopSetProgram || !lift || !profile) return null
    const index = sets.findIndex(s => s.isAMRAP)
    if (index < 0) return null
    const currentTopLbs = toStorageLbs(effectiveMainWeight(index), units)
    if (currentTopLbs <= 0) return null
    const range = topSetRepRange(lift, programType)
    const recent = recentMainLiftTopSets(setLogs, lift, 3).map((l) => ({
      weightLbs: l.weight,
      actualReps: l.actualReps ?? 0,
    }))
    const out = nextTopSetRpe({
      currentTopSetLbs: currentTopLbs,
      lastActualReps: actualReps,
      lastRir: rir,
      repRangeMin: sets[index].repRangeMin ?? range.min,
      repRangeMax: sets[index].repRangeMax ?? range.max,
      incrementLbs: liftProgressionAmount(lift, 'lbs'),
      recentHistory: recent,
    })
    return { weightLbs: out.weightLbs, message: out.message }
  }

  /** Suggested next set for an accessory based on its progressionType and history. */
  function accessorySuggestion(ex: AccessoryExercise): { weight: number; reps: number; message: string } | null {
    if (!isTopSetProgram || isChestArms) return null
    const pType = ex.progressionType ?? ProgressionType.Fixed
    if (pType === ProgressionType.Fixed || pType === ProgressionType.RepsOnly || pType === ProgressionType.RomStages) return null
    const range = ex.repRangeMin !== undefined && ex.repRangeMax !== undefined
      ? { min: ex.repRangeMin, max: ex.repRangeMax }
      : { min: Math.max(1, ex.reps - 2), max: ex.reps }
    const last = lastAccessorySession(setLogs, ex.name)
    if (!last) return null
    if (pType === ProgressionType.RepsThenLoad) {
      const s = nextRepsThenLoad({
        lastSession: last,
        bodyWeightLbs: ex.weightType === AccessoryWeightType.Bodyweight ? (profile?.bodyWeightLbs ?? 0) : 0,
        repRangeMin: range.min,
        repRangeMax: range.max,
        incrementLbs: 5,
      })
      return { weight: displayRound(s.weightLbs, units), reps: s.targetReps, message: s.message }
    }
    const s = nextDoubleProgression({
      lastSession: last,
      repRangeMin: range.min,
      repRangeMax: range.max,
      incrementLbs: 5,
      minWeightLbs: ex.weightType === AccessoryWeightType.Bodyweight ? (profile?.bodyWeightLbs ?? 0) : 0,
    })
    return { weight: displayRound(s.weightLbs, units), reps: s.targetReps, message: s.message }
  }

  function minRepsToBeat(target: number, weight: number): number | null {
    if (target <= 0 || weight <= 0) return null
    const exact = 37 - (weight * 36) / target
    const minR = Math.ceil(exact)
    const needed = exact === minR ? minR + 1 : minR
    if (needed < 1 || needed >= 37) return null
    return needed
  }

  // ---- Actions ----

  const restNotifyEnabled = useStore((s) => s.restNotifyEnabled)

  function startSession() {
    if (restNotifyEnabled) requestNotificationPermission()
    const w: Record<string, string> = {}
    const r: Record<string, string> = {}
    const a: Record<string, string> = {}
    for (const ex of accessories) {
      const dw = prefillWeight(ex)
      const dr = defaultReps(ex)
      const nextReps = isChestArms && !isDeload ? nextWorkingSets(ex, activeDay, sessions, setLogs)?.reps : undefined
      const isBW = ex.weightType === AccessoryWeightType.Bodyweight
      const added = isBW && bwDisplay != null
        ? Math.max(0, Math.round(((Number(dw) || bwDisplay) - bwDisplay) * 2) / 2)
        : 0
      for (let i = 0; i < ex.sets; i++) {
        const key = `${ex.name}-${i}`
        if (ex.weightType !== AccessoryWeightType.NoWeight) w[key] = dw
        r[key] = nextReps ? String(nextReps[i]) : dr
        if (isBW && bwDisplay != null && added > 0) a[key] = String(added)
      }
    }
    if (isChestArms) {
      for (const ex of accessories.filter(e => e.warmup)) {
        for (let i=0;i<3;i++) {
          const key = `warmup-${ex.id}-${i}`
          w[key] = String(workingWarmupWeight(Number(w[`${ex.name}-0`]) || 0, [0.5,0.7,0.85][i], units))
          r[key] = String([5,3,2][i])
        }
      }
    }
    setCollapsedSections(new Set())
    setEditedTM('')
    updateAW({
      isActive: true,
      units, bodyWeightLbs: profile.bodyWeightLbs, prescription: structuredClone(accessories), mainPlan: sets,
      supplementalPlan: suppOverride, variantPlan: currentVariant,
      plannedAccWeights: w, plannedAccReps: r,
      ...(isChestArms ? { programType, cycleNumber: profile.cycleNumber,
        accRir: {}, warmups: [], warmupOverrides: [] } : {}),
      startTime: Date.now(),
      day: nextDay,
      liftRawValue: lift ?? 0,
      week: isDeload ? 0 : profile.currentWeek,  // week 0 = deload
      deloadType,
      tmLbs: lift ? useStore.getState().getTrainingMax(lift) : null,
      topSetLbs: isTopSetProgram && lift ? (profile.hypertrophyTopSets?.[lift] ?? null) : null,
      amrapReps: 0, topSetRir: null,
      completedMain: [],
      completedAccessory: [],
      accWeights: w,
      accReps: r,
      accAdded: a,
      mainWeights: {},
      mainReps: {},
      setTiming: emptySetTiming(),
      lastSetTime: null,
      showRestTimer: false,
    })
  }

  function startNextSet() {
    const current = useStore.getState().activeWorkout
    if (!current.isActive) return
    const timing = startTimedSet(current.setTiming, Date.now())
    if (timing !== current.setTiming) updateAW({ setTiming: timing, showRestTimer: false })
  }

  function cancelSetStart() {
    const current = useStore.getState().activeWorkout
    updateAW({ setTiming: cancelTimedSet(current.setTiming), showRestTimer: current.lastSetTime != null })
    setValidationMessage('')
  }

  // Save the event and checkbox together in one persisted store update.
  function completionTimingPatch(key: string, completed: boolean, hasMore: boolean) {
    const state = useStore.getState()
    const timing = state.activeWorkout.setTiming
    if (!completed) {
      const next = undoTimedSet(timing, key)
      return { setTiming: next, ...(timing.anchorKey === key ? { lastSetTime: null, showRestTimer: false } : {}) }
    }
    // A workout resumed from the older End set workflow can already have a
    // measurement. Confirm it without overwriting the recorded finish.
    if (timing.completed[key]) return !hasMore && timing.anchorKey === key ? { showRestTimer: false } : {}
    const now = Date.now()
    return {
      setTiming: completeTimedSet(timing, key, now, state.restNotifyEnabled ? state.restNotifyMinutes * 60 : undefined),
      lastSetTime: now,
      showRestTimer: hasMore,
    }
  }

  function toggleSet(type: 'main', index: number): void
  function toggleSet(type: 'accessory', key: string): void
  function toggleSet(type: 'main' | 'accessory', id: number | string) {
    if (!aw.isActive) return

    if (type === 'main') {
      const index = id as number
      const next = new Set(completedMain)
      if (next.has(index)) {
        next.delete(index)
      } else {
        const w = aw.mainWeights?.[index]
        const r = aw.mainReps?.[index]
        if ((w && !(Number(w) > 0 && Number(w) <= 10000)) ||
            (r && !(Number.isSafeInteger(Number(r)) && Number(r) > 0)) ||
            (sets[index].isAMRAP && !validResult)) {
          setValidationMessage('Enter a valid weight and positive whole reps.')
          return
        }
        if (isTopSetProgram && sets[index].isAMRAP && requireRir && !rirChoices.includes(topSetRir ?? -1)) {
          setValidationMessage(missingRirMessage)
          return
        }
        setValidationMessage('')
        next.add(index)
      }
      updateAW({ completedMain: Array.from(next), ...completionTimingPatch(mainTimingKey(index), next.has(index),
        !(next.size === sets.length && completedAccessory.size === totalAccSets)) })
    } else {
      const key = id as string
      if (!completedAccessory.has(key)) {
        const reps = Number(aw.accReps[key])
        const ex = accessories.find(e => Array.from({length: e.sets}, (_, i) => `${e.name}-${i}`).includes(key))
        if (!Number.isInteger(reps) || reps <= 0 || !ex) { setValidationMessage('Enter positive whole reps before completing a set.'); return }
        const weight = Number(aw.accWeights[key])
        if (ex.weightType !== AccessoryWeightType.NoWeight && (!Number.isFinite(weight) || weight < 0 ||
          (isChestArms && weight === 0 && (ex.weightType !== AccessoryWeightType.Bodyweight || bwDisplay == null)))) { setValidationMessage('Enter a valid working weight before completing a set.'); return }
        if (isChestArms && requireRir && !rirChoices.includes(aw.accRir?.[key] ?? -1)) {
          setValidationMessage(missingRirMessage)
          return
        }
        setValidationMessage('')
      }
      const next = new Set(completedAccessory)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      updateAW({ completedAccessory: Array.from(next), ...completionTimingPatch(accessoryTimingKey(key), next.has(key),
        !(next.size === totalAccSets && completedMain.size === sets.length)) })
    }
  }

  function updateMainWeight(index: number, value: string) {
    updateAW({ mainWeights: { ...(aw.mainWeights ?? {}), [index]: value } })
  }

  function updateMainReps(index: number, value: string) {
    updateAW({ mainReps: { ...(aw.mainReps ?? {}), [index]: value } })
  }

  function updateAccWeight(exercise: AccessoryExercise, setIndex: number, value: string) {
    const next = { ...aw.accWeights }
    const key = `${exercise.name}-${setIndex}`
    next[key] = value
    updateAW({ accWeights: next })
  }

  /** Bodyweight accessories: the user edits added weight; accWeights keeps holding
   *  the total (BW + added) so the save path and history stay unchanged. */
  function updateAccAdded(exercise: AccessoryExercise, setIndex: number, value: string) {
    if (bwDisplay == null) return
    const total = String(bwDisplay + (Number(value) || 0))
    const nextAdded = { ...(aw.accAdded ?? {}) }
    const nextW = { ...aw.accWeights }
    const key = `${exercise.name}-${setIndex}`
    nextAdded[key] = value
    nextW[key] = total
    updateAW({ accAdded: nextAdded, accWeights: nextW })
  }

  /** Display value for the added-weight input. Prefers the raw text the user typed;
   *  otherwise derives it from the stored total (covers in-flight workouts persisted
   *  before accAdded existed). */
  function addedValue(key: string): string {
    if (bwDisplay == null) return ''
    const raw = (aw.accAdded ?? {})[key]
    if (raw !== undefined) return raw
    const total = Number(aw.accWeights[key] || '') || bwDisplay
    const added = Math.max(0, Math.round((total - bwDisplay) * 2) / 2)
    return added > 0 ? String(added) : ''
  }

  function updateAccRep(exercise: AccessoryExercise, setIndex: number, value: string) {
    const next = { ...aw.accReps }
    const key = `${exercise.name}-${setIndex}`
    next[key] = value
    updateAW({ accReps: next })
  }

  function finishWorkout() {
    if (!profile) return
    // Double-tap guard: saveWorkout/advanceDay are not idempotent, so a second
    // tap must no-op. The fresh getState() read catches taps that land after
    // clearAW() but before React re-renders; the ref catches same-tick reentry.
    if (finishingRef.current || !useStore.getState().activeWorkout.isActive) return
    finishingRef.current = true
    try {
      finishWorkoutInner()
    } finally {
      finishingRef.current = false
    }
  }

  function plannedAccessoryWeight(key: string) {
    const value = aw.plannedAccWeights?.[key]
    return value ? toStorageLbs(Number(value), units) : null
  }

  function plannedLogs() {
    type Log = Parameters<typeof saveWorkout>[1][number]
    const rows: { key: string; log: Log }[] = []
    const appendLog = (key: string, log: Log) => rows.push({ key, log })

    for (let i = 0; i < sets.length; i++) {
      const s = sets[i]
      const completed = completedMain.has(i) && (!s.isAMRAP || validResult)
      const weight = effectiveMainWeight(i)  // in display units
      const weightLbs = toStorageLbs(weight, units)  // convert to lbs for storage
      const reps = effectiveMainReps(i)
      const exerciseName = s.isSupplemental && suppOverride
        ? suppOverride.exercise.name
        : (lift ? liftDisplayName(lift) : 'Main Lift')
      appendLog(mainTimingKey(i), {
        exerciseName,
        isSupplemental: s.isSupplemental,
        isMainLift: true,
        ...(s.isWarmup ? { isWarmup: true } : {}),
        setIndex: i,
        weight: weightLbs,
        plannedWeight: toStorageLbs(displayRound(s.weight, units), units),
        targetReps: s.targetReps,
        actualReps: completed ? (s.isAMRAP ? aw.amrapReps : reps) : null,
        isAMRAP: s.isAMRAP,
        isCompleted: completed,
        completedAt: completed ? new Date().toISOString() : null,
        // Persist RIR on the hypertrophy top-set only (the lone AMRAP entry).
        ...(s.isAMRAP && isTopSetProgram && completed ? { rir: topSetRir } : {}),
        // Persist the prescribed rep-range so history can tell top sets from true AMRAPs.
        ...(s.repRangeMin !== undefined ? { repRangeMin: s.repRangeMin, repRangeMax: s.repRangeMax } : {}),
      })
    }

    for (const ex of accessories) {
      for (let i = 0; i < ex.sets; i++) {
        const key = `${ex.name}-${i}`
        const completed = completedAccessory.has(key)
        const accW = Number(aw.accWeights[key] || '0') || 0
        appendLog(accessoryTimingKey(key), {
          exerciseName: ex.name,
          isSupplemental: false,
          ...prescribedRestFields(ex.notes),
          isMainLift: false,
          setIndex: i,
          weight: toStorageLbs(accW, units),  // user entered in display units
          plannedWeight: plannedAccessoryWeight(key),
          targetReps: Number(aw.plannedAccReps?.[key]) || ex.reps,
          repRangeMin: ex.repRangeMin, repRangeMax: ex.repRangeMax,
          actualReps: completed ? Number(aw.accReps[key]) : null,
          ...(isChestArms ? { exerciseId: ex.id, weightType: ex.weightType,
            rir: aw.accRir?.[key] ?? null } : {}),
          isAMRAP: false,
          isCompleted: completed,
          completedAt: completed ? new Date().toISOString() : null,
        })
      }
    }

    if (isChestArms) {
      for (const ex of accessories.filter(e => e.warmup)) {
        for (let i = 0; i < 3; i++) {
          const markedComplete = (aw.warmups ?? []).includes(`${ex.id}-${i}`)
          const key = `warmup-${ex.id}-${i}`
          const workingWeight = Number(aw.accWeights[`${ex.name}-0`]) || 0
          const weight = Number(aw.accWeights[key] ?? workingWarmupWeight(workingWeight, [0.5, 0.7, 0.85][i], units))
          const reps = Number(aw.accReps[key] ?? [5, 3, 2][i])
          const valid = Number.isFinite(weight) && weight >= 0 && Number.isInteger(reps) && reps > 0
          const completed = markedComplete && valid
          appendLog(warmupTimingKey(key), { exerciseId: ex.id, exerciseName: ex.name, isMainLift: false,
            isWarmup: true, setIndex: i - 3, weight: toStorageLbs(Number.isFinite(weight) && weight >= 0 ? weight : 0, units),
            plannedWeight: plannedAccessoryWeight(key), targetReps: [5,3,2][i], actualReps: completed ? reps : null,
            isAMRAP: false, isCompleted: completed, completedAt: completed ? new Date().toISOString() : null })
        }
      }
    }
    return attachMeasuredTiming(aw.setTiming, rows)
  }

  function finishWorkoutInner() {
    const duration = aw.startTime ? Math.floor((Date.now() - aw.startTime) / 1000) : 0
    const logEntries = plannedLogs()
    const curAmrapReps = logEntries.find(l => l.isAMRAP && l.isCompleted)?.actualReps ?? 0
    saveWorkout(
      {
        date: new Date().toISOString(),
        liftRawValue: lift ?? 0,  // 0 = no main lift (hypertrophy Pull day)
        week: activeWeek,
        cycleNumber: aw.cycleNumber ?? profile.cycleNumber,
        ...(isChestArms ? { programType, programDay: activeDay, dayLabel: dayLabel(programType, activeDay),
          prescription: structuredClone(accessories),
          workingSetsCompleted: accessories.filter(ex => !ex.optional).every(ex => Array.from({length: ex.sets}, (_, i) => `${ex.name}-${i}`)
            .every(k => completedAccessory.has(k) && Number.isInteger(Number(aw.accReps[k])) && Number(aw.accReps[k]) >= (ex.repRangeMin ?? ex.reps))) } : {}),
        durationSeconds: duration,
        variant: currentVariant,
        ...(deloadType ? { deloadType } : {}),
      },
      logEntries,
    )

    // TM retest: apply the (possibly edited) new TM and reseed next cycle's top set.
    if (isRetestDay && lift && retestDone && newTmLbs && newTmLbs > 0) {
      updateProfile({
        [trainingMaxField(lift)]: newTmLbs,
        hypertrophyTopSets: {
          ...(profile.hypertrophyTopSets ?? {}),
          [lift]: reseedTopSetFromTM(getProgram(programType), newTmLbs, units),
        },
      })
    }

    // Hypertrophy: bump the stored top-set weight for next session via the autoprogression algo.
    // Deload days never move the top set.
    if (!isDeload && isTopSetProgram && lift && curAmrapReps > 0) {
      const next = computeNextHypertrophyTopSet(curAmrapReps, topSetRir)
      if (next) {
        updateProfile({
          hypertrophyTopSets: {
            ...(profile.hypertrophyTopSets ?? {}),
            [lift]: next.weightLbs,
          },
        })
      }
    }

    // Wilks
    if (profile.bodyWeightLbs && profile.bodyWeightLbs > 0) {
      // saveWorkout() above has already appended this session's logs to the store,
      // so the best e1RMs below include today's sets (AMRAP or straight working sets).
      const allLogs = useStore.getState().setLogs
      const bestFor = (l: MainLift) => bestLiftE1RM(allLogs, l)?.e1rm ?? 0
      const sq = bestFor(ML.Squat)
      const bp = bestFor(ML.BenchPress)
      const dl = bestFor(ML.Deadlift)
      if (sq > 0 || bp > 0 || dl > 0) {
        const w = calculateWilks(profile.bodyWeightLbs, sq, bp, dl, profile.sex ?? 'male', 'lbs')
        if (w !== null) {
          addWilksEntry({
            date: new Date().toISOString(),
            bodyWeightLbs: profile.bodyWeightLbs,
            squatE1RM: sq,
            benchE1RM: bp,
            deadliftE1RM: dl,
            total: sq + bp + dl,
            wilksScore: w,
          })
        }
      }
    }

    if (isDeload) advanceDeloadDay(activeDay)
    else advanceDay(activeDay)
    clearAW()
    setValidationMessage('')
    setShowFinishAlert(false)
  }

  const fmtElapsed = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`
  // PRs count every session, deloads and retests included.
  const bestE1RM = lift ? (bestLiftE1RM(allSetLogs, lift)?.e1rm ?? null) : null

  // TM retest: live e1RM → suggested TM from the top set's weight × reps.
  const retestIndex = isRetestDay ? sets.findIndex((s) => s.isAMRAP) : -1
  const validResult = Number.isSafeInteger(aw.amrapReps) && aw.amrapReps > 0
  const planned = showFinishAlert ? plannedLogs() : []
  const missing = planned.filter(l => !l.isCompleted)
  const done = planned.length - missing.length
  const unfinished = new Map<string, number>()
  for (const log of missing) {
    const name = log.exerciseName + (log.isWarmup ? ' (warm-up)' : '')
    unfinished.set(name, (unfinished.get(name) ?? 0) + 1)
  }
  const retestDone = validResult && retestIndex >= 0 && completedMain.has(retestIndex)
  const retestWeightLbs = retestIndex >= 0 ? toStorageLbs(effectiveMainWeight(retestIndex), units) : 0
  const retestE1RM = retestIndex >= 0 && aw.amrapReps > 0 ? estimated1RM(retestWeightLbs, aw.amrapReps) : null
  const suggestedTM = retestIndex >= 0 && aw.amrapReps > 0 ? suggestedTMFromRetest(retestWeightLbs, aw.amrapReps, units) : null
  const newTmLbs = toStorageLbs(Number(editedTM) || 0, units) || suggestedTM

  const warmupWorkingComplete = warmupWorkingIndices.every(({ index }) => completedMain.has(index))
  const supplementalComplete = supplementalIndices.every(({ index }) => completedMain.has(index))

  const completionBadge = (done: boolean, count: number) =>
    aw.isActive && done ? <span className="text-xs text-[var(--color-green)]">✓ {count}/{count}</span> : undefined

  // ---- Render ----
  // Next-workout picker: any still-pending day of the current week can be started
  // next. Shown only before the workout starts, and only when there's a real choice.
  const completedDays = (profile.isDeloading ? profile.deloadCompletedDays : profile.completedDaysThisWeek) ?? []
  const showDayPicker = !aw.isActive && completedDays.length < 3
  const deloadDaysLeftAfter = remainingDays([...completedDays, activeDay]).length
  const dayName = isTopSetProgram ? dayLabel(programType, activeDay) : (lift ? liftDisplayName(lift) : '')
  const mainSectionTitle = isRetestDay
    ? `Work Up to a Hard Top Set – ${lift ? liftDisplayName(lift) : ''}`
    : deloadType === DT.TMTest
      ? `Work Up to TM – ${lift ? liftDisplayName(lift) : ''}`
      : isDeload
        ? `Deload Sets – ${lift ? liftDisplayName(lift) : ''}`
        : isTopSetProgram ? `Warmups + Top Set – ${lift ? liftDisplayName(lift) : ''}` : 'Warmups + 5/3/1'

  // 5/3/1 always needs a lift; hypertrophy day 4 (Pull Focus) has no top-set main.
  if (!lift && !isTopSetProgram) return null
  return (
    <div className="p-4 pb-2 space-y-4">
      {/* Header */}
      <div className="bg-[#1c1c1e] rounded-xl p-4">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-xl font-bold">
              {isDeload ? deloadLabel : `Week ${activeWeek}`}: {dayName}
            </h1>
            <p className="text-sm text-[#8e8e93]">
              Cycle {profile.cycleNumber} · Day {activeDay} of 4
              {isDeload ? ` · ${deloadLabel} Week` : isTopSetProgram ? ` · ${programLabel(programType)}` : ` · ${variantConfig.shortLabel}`}
            </p>
          </div>
          {aw.isActive && (
            <div className="text-right">
              <div className="text-xl font-medium tabular-nums">{fmtElapsed}</div>
              <div className="text-xs text-[#8e8e93]">Elapsed</div>
            </div>
          )}
        </div>
        {showDayPicker && (
          <div className="mt-3">
            <div className="text-xs text-[#8e8e93] mb-1.5">Up next — pick a lift</div>
            <div className="flex gap-1.5">
              {[1, 2, 3, 4].map((d) => {
                const done = completedDays.includes(d)
                const selected = d === nextDay
                return (
                  <button
                    key={d}
                    onClick={() => { if (!done && !selected) selectNextWorkoutDay(d) }}
                    disabled={done}
                    className={`flex-1 py-2 px-1 rounded-lg text-xs font-semibold ${
                      selected
                        ? 'bg-[var(--color-accent)] text-white'
                        : done
                          ? 'bg-[#2c2c2e] text-[#636366]'
                          : 'bg-[#38383a] text-white'
                    }`}
                  >
                    {programDayChipLabel(getProgram(programType), d, profile.dayOrder)}
                    {done ? ' ✓' : ''}
                  </button>
                )
              })}
            </div>
          </div>
        )}
        {!aw.isActive && (
          <button
            onClick={startSession}
            className="w-full mt-3 py-3 rounded-xl bg-[var(--color-accent)] font-semibold text-white text-center text-base"
          >
            Start {isDeload ? `${deloadLabel} Workout` : 'Workout'}
          </button>
        )}
      </div>

      {isDeload && (
        <div className="bg-[#1c1c1e] rounded-xl p-4 text-sm space-y-2">
          <p>
            {isRetestDay
              ? 'Work up to a hard top set (RPE 8-9, 1-2 RIR). Its result sets your new training max.'
              : deloadType === DT.TMTest
                ? 'Work up to your training max for a single.'
                : 'Recovery week: light main work, accessories at about half the sets and ~80% of your usual load. Stay well short of failure.'}
          </p>
          <p className="text-xs text-[#8e8e93]">
            {deloadLabel} sessions are saved to History and PRs, but they don't change your progression, next-session suggestions or prefilled weights.
          </p>
          {!aw.isActive && (
            <button onClick={() => setShowEndDeloadAlert(true)} className="text-sm text-[var(--color-orange)]">
              End {deloadLabel} Week Early
            </button>
          )}
        </div>
      )}

      {aw.isActive && <p className="text-sm text-[#aeaeb2]">Mark sets complete as usual to track set-to-set time. Tap Start next set on the rest timer only if you want to measure rest separately. Tap weight or reps to edit main-set results.</p>}
      {validationMessage && <p role="alert" className="sticky top-0 z-10 bg-black text-red-300">{validationMessage}</p>}
      {isChestArms && (
        <div className="bg-[#1c1c1e] rounded-xl p-4 text-sm space-y-2">

          {!isDeload && <p>Start at 2–3 RIR; progress toward 1–2. Good form, no failure required. About 60 minutes; rest is advisory.</p>}
          <p>Suggested starting weights are editable; adjust to leave {isDeload ? '3+' : '2–3'} reps in reserve. Dumbbell weights are per dumbbell; unilateral reps are per side. Bodyweight loads are stored as total BW + added weight.</p>
          <p>You may alternate curl and triceps sets to save time; log each separately.</p>
          {!aw.isActive && plan.filter(e => e.optional).map(ex => {
            const on = isOptionalEnabled(aw, ex.id)
            return (
            <button key={ex.id} role="switch" aria-checked={on}
              onClick={() => updateAW({disabledOptional: plan.filter(e => e.optional && (e.id === ex.id ? on : !isOptionalEnabled(aw, e.id))).map(e => e.id)})}
              className="w-full flex items-center justify-between gap-3 py-2 text-left">
              <span>Include optional {ex.name} ({ex.sets} sets)</span>
              <span className={`w-11 h-6 rounded-full p-0.5 shrink-0 ${on ? 'bg-[var(--color-green)]' : 'bg-[#38383a]'}`}>
                <span className={`block bg-white rounded-full w-5 h-5 transition-transform ${on ? 'translate-x-5' : ''}`} />
              </span>
            </button>
          )})}
        </div>
      )}
      {/* Rest Timer - sticky inline bar */}
      {aw.setTiming.running ? (
        <RestTimer lastSetTime={aw.setTiming.running.startedAt} isSetInProgress onCancel={cancelSetStart} />
      ) : aw.showRestTimer && aw.lastSetTime != null ? (
        <RestTimer lastSetTime={aw.lastSetTime} onStart={startNextSet} />
      ) : null}

      {/* Warmups + Top Set (hypertrophy) or Warmups + 5/3/1 working sets */}
      {sets.length > 0 && (
        <CollapsibleSection
          title={mainSectionTitle}
          isCollapsed={collapsedSections.has('warmup-working')}
          onToggle={() => toggleSection('warmup-working')}
          badge={completionBadge(warmupWorkingComplete, warmupWorkingIndices.length)}
        >
          {warmupWorkingIndices.map(({ set: s, index: i }) => (
            <div key={s.id}>
              <MainSetCard
                set={s}
                isActive={aw.isActive}
                isCompleted={completedMain.has(i)}
                amrapReps={aw.amrapReps}
                setAmrapReps={(v) => updateAW({ amrapReps: v })}
                bestE1RM={bestE1RM !== null ? toDisplayWeight(bestE1RM, units) : null}
                minRepsToBeat={minRepsToBeat}
                overrideWeight={aw.mainWeights?.[i]}
                overrideReps={aw.mainReps?.[i]}
                onWeightChange={(v) => updateMainWeight(i, v)}
                onRepsChange={(v) => updateMainReps(i, v)}
                onToggle={() => toggleSet('main', i)}
                units={units}
                showPercentage={!isTopSetProgram || isDeload}
              />
              {/* RIR picker — only on the hypertrophy top set, while active and not yet completed */}
              {isTopSetProgram && s.isAMRAP && aw.isActive && !completedMain.has(i) && (
                <div className="ml-10 mb-3 mt-1" onClick={(e) => e.stopPropagation()}>
                  <div id="top-set-rir-label" className="text-xs text-[#8e8e93] mb-1.5">Reps in reserve ({requireRir ? 'required' : 'optional'})</div>
                  <div role="group" aria-labelledby="top-set-rir-label" className="flex gap-1.5">
                    {rirChoices.map((r) => {
                      const selected = topSetRir === r
                      return (
                        <button
                          key={r}
                          aria-pressed={selected}
                          onClick={() => {
                            updateAW({topSetRir: selected ? null : r})
                            if (validationMessage === missingRirMessage) setValidationMessage('')
                          }}
                          className={`flex-1 py-1.5 text-xs font-semibold rounded-md ${
                            selected ? 'bg-[var(--color-accent)] text-white' : 'bg-[#38383a] text-[#8e8e93]'
                          }`}
                        >
                          {r === 3 ? '3+' : r}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          ))}
        </CollapsibleSection>
      )}

      {/* Retest result → new TM suggestion */}
      {isRetestDay && retestE1RM !== null && suggestedTM !== null && (
        <div className="bg-[#1c1c1e] rounded-xl p-4 space-y-2">
          <h2 className="text-xs uppercase tracking-wider text-[#8e8e93]">New Training Max</h2>
          <div className="text-sm text-[#8e8e93]">
            e1RM ≈ <span className="text-white font-semibold">{displayRound(retestE1RM, units)} {units}</span>
            {' → '}suggested TM (85%): <span className="text-[var(--color-accent)] font-semibold">{displayRound(suggestedTM, units)} {units}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm">TM</span>
            <input
              type="number"
              inputMode="decimal"
              placeholder={String(displayRound(suggestedTM, units))}
              value={editedTM}
              onChange={(e) => setEditedTM(e.target.value)}
              className="w-24 text-right text-sm py-1 px-2"
            />
            <span className="text-xs text-[#8e8e93]">{units}</span>
          </div>
          {newTmLbs && newTmLbs > 0 && (
            <div className="text-xs text-[#8e8e93]">
              Next cycle's top set starts at{' '}
              <span className="text-white">{displayRound(reseedTopSetFromTM(getProgram(programType), newTmLbs, units), units)} {units}</span>.
              {retestDone ? ' Applied when you finish this workout.' : ' Complete the top set to apply it.'}
            </div>
          )}
        </div>
      )}

      {/* 5/3/1 Supplemental Sets — not present in hypertrophy */}
      {!isTopSetProgram && supplementalIndices.length > 0 && (
        <CollapsibleSection
          title={`${variantConfig.shortLabel} ${variantConfig.supplementalSets}×${variantConfig.supplementalReps} – ${suppDisplayName}`}
          isCollapsed={collapsedSections.has('supplemental')}
          onToggle={() => toggleSection('supplemental')}
          badge={completionBadge(supplementalComplete, supplementalIndices.length)}
        >
          {supplementalIndices.map(({ set: s, index: i }) => (
            <MainSetCard
              key={s.id}
              set={s}
              isActive={aw.isActive}
              isCompleted={completedMain.has(i)}
              amrapReps={aw.amrapReps}
              setAmrapReps={(v) => updateAW({ amrapReps: v })}
              bestE1RM={bestE1RM !== null ? toDisplayWeight(bestE1RM, units) : null}
              minRepsToBeat={minRepsToBeat}
              overrideWeight={aw.mainWeights?.[i]}
              overrideReps={aw.mainReps?.[i]}
              onWeightChange={(v) => updateMainWeight(i, v)}
              onRepsChange={(v) => updateMainReps(i, v)}
              onToggle={() => toggleSet('main', i)}
              units={units}
              showPlates={suppShowPlates}
            />
          ))}
        </CollapsibleSection>
      )}

      {/* Accessories */}
      {accessories.map((ex) => {
        const sectionId = `acc-${ex.name}`
        const accKeys = Array.from({ length: ex.sets }, (_, i) => `${ex.name}-${i}`)
        const allAccDone = accKeys.every((k) => completedAccessory.has(k))
        const repsLabel =
          ex.repRangeMin !== undefined && ex.repRangeMax !== undefined
            ? `${ex.repRangeMin}-${ex.repRangeMax}`
            : String(ex.reps)
        const instructions = accessoryInstructions(ex)
        const suggestion = accessorySuggestion(ex)
        return (
          <CollapsibleSection
            key={ex.id}
            title={ex.name}
            isCollapsed={collapsedSections.has(sectionId)}
            onToggle={() => toggleSection(sectionId)}
            badge={completionBadge(allAccDone, ex.sets)}
            trailing={<span className="text-xs text-[#8e8e93]">{ex.sets}x{repsLabel}</span>}
          >
            {instructions && (
              <div className="text-xs text-[#8e8e93] -mt-1 mb-2">{instructions}</div>
            )}
            {ex.weightType === AccessoryWeightType.Bodyweight && bwDisplay == null && (
              <div className="text-xs text-[#8e8e93] -mt-1 mb-2">
                Enter TOTAL weight (bodyweight + added), or set your bodyweight in Settings for separate added-load entry.
              </div>
            )}
            {isChestArms && !isDeload && (() => {
              const next = nextWorkingSets(ex, activeDay, sessions, setLogs)
              const load = (lbs: number) => ex.weightType === AccessoryWeightType.NoWeight ? ''
                : `${workingWeightDisplay(lbs, units)}${ex.weightType === AccessoryWeightType.Bodyweight ? ' total' : ''} × `
              return <div className="text-xs text-[var(--color-accent)] mb-2 space-y-2">
                <p>{ex.weightType === AccessoryWeightType.NoWeight || (ex.progressionType !== ProgressionType.Double && ex.progressionType !== ProgressionType.RepsThenLoad)
                  ? 'Build controlled reps and range of motion; no automatic load increase.'
                  : `Hit ${ex.sets}×${ex.repRangeMax ?? ex.reps} with good form and at least 1 RIR on every set in a completed session to add +${workingWeightDisplay(ex.incrementLbs ?? 5, units)} ${units}. Otherwise keep the load and build reps.`}</p>
                {next && <p>Last: {load(next.lastWeight)}{next.lastReps.map(r => r ?? '–').join('/')} → {next.addedLoad ? `${load(next.weight)}${next.reps.join('/')}` : `aim ${next.reps.join('/')}`}</p>}
              </div>
            })()}
            {suggestion && !isDeload && (
              <div className="text-xs text-[var(--color-accent)] mb-2">{suggestion.message}</div>
            )}
            {isChestArms && !isDeload && !workingSetGuidance(ex, activeDay, sessions, setLogs).weight && (
              <p className="text-xs text-[#8e8e93] mb-2">{startingWorkingWeight(ex, setLogs, {...profile, units}).source}</p>
            )}
            {isChestArms && ex.warmup && <div role="group" aria-label={`${ex.name} warmups`}>
              {[0.5,0.7,0.85].map((fraction,i) => {
                const key = `warmup-${ex.id}-${i}`
                const weight = workingWarmupWeight(Number(aw.accWeights[`${ex.name}-0`] ?? prefillWeight(ex)) || 0, fraction, units)
                const completed = (aw.warmups ?? []).includes(`${ex.id}-${i}`)
                return <MainSetCard key={key} inputLabel={`${ex.name} warm-up ${i+1}`}
                  set={{id:key,setNumber:i+1,percentage:fraction,targetReps:[5,3,2][i],isWarmup:true,isAMRAP:false,isSupplemental:false,weight:plannedAccessoryWeight(key) ?? toStorageLbs(weight,units)}}
                  isActive={aw.isActive} isCompleted={completed} units={units}
                  amrapReps={0} setAmrapReps={() => {}} bestE1RM={null} minRepsToBeat={() => null}
                  plannedDisplayWeight={Number(aw.plannedAccWeights?.[key] ?? weight)}
                  overrideWeight={aw.accWeights[key]} overrideReps={aw.accReps[key]}
                  onWeightChange={value => updateAW({accWeights:{...aw.accWeights,[key]:value},warmupOverrides:[...(aw.warmupOverrides ?? []),key]})}
                  onRepsChange={value => updateAW({accReps:{...aw.accReps,[key]:value}})}
                  onToggle={() => {
                    if (!aw.isActive) return
                    const reps = Number(aw.accReps[key] ?? [5,3,2][i])
                    const load = Number(aw.accWeights[key] ?? weight)
                    if (!completed && (!Number.isSafeInteger(reps) || reps <= 0 || !Number.isFinite(load) || load <= 0)) {
                      setValidationMessage('Enter a valid weight and positive whole reps.')
                      return
                    }
                    setValidationMessage('')
                    updateAW({warmups:completed ? (aw.warmups ?? []).filter(k => k !== `${ex.id}-${i}`) : [...(aw.warmups ?? []),`${ex.id}-${i}`],
                      accWeights:{...aw.accWeights,[key]:aw.accWeights[key] ?? String(weight)},
                      ...completionTimingPatch(warmupTimingKey(key), !completed, true)})
                  }} />
              })}
            </div>}
            {Array.from({ length: ex.sets }, (_, si) => {
              const key = `${ex.name}-${si}`
              const completed = completedAccessory.has(key)
              const accWeight = Number(aw.accWeights[key] || prefillWeight(ex)) || 0
              return (
                <div
                  key={key}
                  className={`py-4 ${completed ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => toggleSet('accessory', key)}
                      className="flex items-center justify-center w-11 h-11 -ml-1 shrink-0"
                      aria-label={completed ? 'Mark incomplete' : 'Mark complete'}
                    >
                      <span className={`text-2xl ${completed ? 'text-[var(--color-green)]' : 'text-[#48484a]'}`}>
                        {completed ? '✓' : '○'}
                      </span>
                    </button>
                    <span className="text-base">Set {si + 1}</span>
                    <div className="flex-1" />

                    {/* Weight */}
                    {ex.weightType !== AccessoryWeightType.NoWeight && (
                      aw.isActive && !completed ? (
                        ex.weightType === AccessoryWeightType.Bodyweight && bwDisplay != null ? (
                          // Locked to bodyweight; only added weight (belt, vest) is editable.
                          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <span className="text-sm text-[#8e8e93] whitespace-nowrap">BW {bwDisplay} +</span>
                            <input
                              type="number"
                              inputMode="decimal"
                              placeholder="0"
                              value={addedValue(key)}
                              onChange={(e) => { e.stopPropagation(); updateAccAdded(ex, si, e.target.value) }}
                              onClick={(e) => e.stopPropagation()}
                              className="w-14 text-right text-base py-1 px-2"
                            />
                          </div>
                        ) : (
                          <input
                            type="number"
                            inputMode="decimal"
                            placeholder={units}
                            value={aw.accWeights[key] ?? ''}
                            onChange={(e) => { e.stopPropagation(); updateAccWeight(ex, si, e.target.value) }}
                            onClick={(e) => e.stopPropagation()}
                            className="w-16 text-right text-base py-1 px-2"
                          />
                        )
                      ) : (
                        accWeight > 0 ? <span className="text-base text-[#8e8e93]">{accWeight} {units}</span> : null
                      )
                    )}

                    {/* Reps */}
                    {aw.isActive && !completed ? (
                      <input
                        type="number"
                        inputMode="numeric"
                        placeholder="reps"
                        value={aw.accReps[key] ?? String(ex.reps)}
                        onChange={(e) => { e.stopPropagation(); updateAccRep(ex, si, e.target.value) }}
                        onClick={(e) => e.stopPropagation()}
                        className="w-14 text-center text-base py-1 px-1"
                      />
                    ) : (
                      <span className={`text-base ${completed ? 'text-[#8e8e93]' : ''}`}>
                        {aw.accReps[key] || repsLabel} reps
                      </span>
                    )}
                  </div>
                  {aw.plannedAccReps && (Number(aw.accReps[key]) !== Number(aw.plannedAccReps[key]) ||
                    (plannedAccessoryWeight(key) != null && Number(aw.plannedAccWeights?.[key]) !== accWeight)) &&
                    <p className="ml-10 text-sm text-[#aeaeb2]">Planned {aw.plannedAccWeights?.[key] && `${aw.plannedAccWeights[key]} ${units} × `}{aw.plannedAccReps[key]} reps{ex.repRangeMin != null && ` (${ex.repRangeMin}–${ex.repRangeMax})`}</p>}
                  {isChestArms && aw.isActive && (
                    <label className="ml-10 mt-2 flex items-center gap-2 text-xs text-[#8e8e93]">
                      RIR ({requireRir ? 'required' : 'optional'})
                      <select aria-label={`${ex.name} set ${si + 1} RIR`} value={aw.accRir?.[key] ?? ''}
                        required={requireRir}
                        onChange={e => {
                          updateAW({accRir: {...aw.accRir, [key]: e.target.value === '' ? null : Number(e.target.value)}})
                          if (validationMessage === missingRirMessage) setValidationMessage('')
                        }}>
                        <option value="" disabled={requireRir && completed}>{requireRir && !completed ? 'Choose RIR' : 'Unlogged'}</option>
                        {rirChoices.map(r => <option key={r} value={r}>{r === 3 ? '3+' : r}</option>)}
                      </select>
                    </label>
                  )}
                  {ex.weightType === AccessoryWeightType.Barbell && accWeight > barbellWeight(units) && (
                    <div className="ml-10 mt-1">
                      <PlateBreakdown weight={accWeight} units={units} />
                    </div>
                  )}
                </div>
              )
            })}
          </CollapsibleSection>
        )
      })}

      {/* Finish Button */}
      {aw.isActive && (
        <button
          onClick={() => setShowFinishAlert(true)}
          className="w-full py-3.5 rounded-xl font-semibold text-base text-[var(--color-green)] bg-[#1c1c1e] text-center"
        >
          Finish {isDeload ? `${deloadLabel} Workout` : 'Workout'}
        </button>
      )}

      {/* Finish Alert */}
      {showFinishAlert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={() => setShowFinishAlert(false)}>
          <div role="dialog" aria-modal="true" aria-label="Finish workout" className="bg-[#2c2c2e] rounded-2xl w-full max-w-sm max-h-[85dvh] overflow-y-auto p-5 text-center" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-lg mb-2">Finish {isDeload ? `${deloadLabel} Workout` : 'Workout'}?</h3>
            <p>{done} of {planned.length} sets complete</p>
            {missing.some(l => l.isAMRAP) && <p className="mt-2 font-semibold text-amber-300">
              Missing {isTopSetProgram || isRetestDay ? 'top set' : 'AMRAP'} result
            </p>}
            {missing.length > 0 && <ul className="mt-3 max-h-[25dvh] overflow-y-auto text-left text-sm">
              {[...unfinished].map(([name, count]) => <li className="py-1" key={name}>{name} · {count} left</li>)}
            </ul>}
            <p className="my-4 text-sm text-[#c7c7cc]">
              {!done ? 'Skipping saves an empty session and advances the schedule. '
                : missing.length ? 'Finishing early saves this partial workout and advances the schedule. '
                : 'This will save your workout and move to the next session. '}
              {isDeload && <>
                    {isRetestDay && retestDone && newTmLbs && newTmLbs > 0 && lift
                      ? `${liftDisplayName(lift)} TM will update to ${displayRound(newTmLbs, units)} ${units}. `
                      : ''}
                    {deloadDaysLeftAfter > 0
                      ? `${deloadDaysLeftAfter} ${deloadNoun} ${deloadDaysLeftAfter === 1 ? 'day' : 'days'} left this week.`
                      : `This is the last ${deloadNoun} day. Your next cycle starts after this.`}
                  </>}
            </p>
            <div className="flex gap-3">
              <button onClick={() => setShowFinishAlert(false)} className="flex-1 py-3 rounded-lg bg-[#38383a] text-sm">{missing.length || !done ? "Keep training" : "Cancel"}</button>
              <button onClick={finishWorkout} className={`flex-1 py-3 rounded-lg font-semibold ${missing.length || !done ? "bg-[#38383a] text-amber-200" : "bg-[var(--color-green)] text-white"}`}>
                {!done ? "Skip session" : missing.length ? "Finish early" : "Finish"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* End deload early */}
      {showEndDeloadAlert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={() => setShowEndDeloadAlert(false)}>
          <div className="bg-[#2c2c2e] rounded-2xl w-full max-w-xs p-6 text-center" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-lg mb-2">End {deloadLabel} Week?</h3>
            <p className="text-base text-[#8e8e93] mb-5">
              The remaining {deloadNoun} days are skipped and Cycle {profile.cycleNumber + 1} starts now. Logged {deloadNoun} workouts stay in History.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setShowEndDeloadAlert(false)} className="flex-1 py-3 rounded-lg bg-[#38383a] text-base">Cancel</button>
              <button onClick={() => { setShowEndDeloadAlert(false); endDeload() }} className="flex-1 py-3 rounded-lg bg-[var(--color-orange)] text-base font-semibold text-white">
                End Now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
