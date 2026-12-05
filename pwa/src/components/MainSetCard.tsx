import { useState, useRef } from 'react'
import type { PrescribedSet, Units } from '../types'
import { displayRound } from '../types'
import { barbellWeight } from '../logic/plates'
import PlateBreakdown from './PlateBreakdown'

interface MainSetCardProps {
  plannedDisplayWeight?: number
  inputLabel?: string
  set: PrescribedSet
  isActive: boolean
  isCompleted: boolean
  amrapReps: number
  setAmrapReps: (v: number) => void
  bestE1RM: number | null
  minRepsToBeat: (target: number, weight: number) => number | null
  overrideWeight: string | undefined
  overrideReps: string | undefined
  onWeightChange: (value: string) => void
  onRepsChange: (value: string) => void
  onToggle: () => void
  units?: Units
  showPlates?: boolean
  // Hypertrophy main-lift percentages reference the working top set (not the TM) and add no
  // information once the weight is visible. Hide them in that context.
  showPercentage?: boolean
}

export default function MainSetCard({
  plannedDisplayWeight, inputLabel, set, isActive, isCompleted, amrapReps, setAmrapReps, bestE1RM, minRepsToBeat,
  overrideWeight, overrideReps, onWeightChange, onRepsChange, onToggle, units = 'lbs',
  showPlates = true, showPercentage = true,
}: MainSetCardProps) {
  const [editingField, setEditingField] = useState<'weight' | 'reps' | null>(null)
  const weightRef = useRef<HTMLInputElement>(null)
  const repsRef = useRef<HTMLInputElement>(null)

  // Prescribed weight converted from stored lbs to display units
  const prescribedDisplayWeight = plannedDisplayWeight ?? displayRound(set.weight, units)

  const displayWeight = (overrideWeight !== undefined && overrideWeight !== '')
    ? Number(overrideWeight) || prescribedDisplayWeight
    : prescribedDisplayWeight
  const displayReps = (overrideReps !== undefined && overrideReps !== '')
    ? Number(overrideReps) || set.targetReps
    : set.targetReps

  const prTarget = bestE1RM !== null ? minRepsToBeat(bestE1RM, displayWeight) : null

  const weightInputValue = overrideWeight !== undefined ? overrideWeight : String(prescribedDisplayWeight)
  const repsInputValue = overrideReps !== undefined ? overrideReps : String(set.targetReps)

  function startEditWeight(e: React.MouseEvent) {
    e.stopPropagation()
    if (!isActive || isCompleted) return
    if (overrideWeight === undefined) onWeightChange(String(prescribedDisplayWeight))
    setEditingField('weight')
    setTimeout(() => weightRef.current?.select(), 0)
  }

  function startEditReps(e: React.MouseEvent) {
    e.stopPropagation()
    if (!isActive || isCompleted) return
    if (overrideReps === undefined) onRepsChange(String(set.targetReps))
    setEditingField('reps')
    setTimeout(() => repsRef.current?.select(), 0)
  }

  const isWeightEdited = overrideWeight !== undefined && overrideWeight !== '' && Number(overrideWeight) !== prescribedDisplayWeight
  const isRepsEdited = overrideReps !== undefined && overrideReps !== '' && Number(overrideReps) !== set.targetReps

  return (
    <div className={`py-4 ${isCompleted && !set.isAMRAP ? 'opacity-50' : ''}`}>
      <div className="flex items-center gap-3">
        <button
          onClick={onToggle}
          className="flex items-center justify-center w-11 h-11 -ml-1 shrink-0"
          aria-label={isCompleted ? 'Mark incomplete' : 'Mark complete'}
        >
          <span className={`text-2xl ${isCompleted ? 'text-[var(--color-green)]' : 'text-[#48484a]'}`}>
            {isCompleted ? '✓' : '○'}
          </span>
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className={`text-xs font-semibold uppercase ${set.isWarmup ? 'text-[#8e8e93]' : set.isSupplemental ? 'text-[var(--color-yellow)]' : 'text-[var(--color-accent)]'}`}>
              {set.isWarmup ? 'Warmup' : set.isSupplemental ? 'Supplemental' : 'Working'}
            </span>
            {showPercentage && (
              <span className="text-xs text-[#8e8e93]">{Math.round(set.percentage * 100)}%</span>
            )}
          </div>

          {/* Weight: tap text to edit, blur to close */}
          {editingField === 'weight' ? (
            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              <input
                aria-label={inputLabel ? `${inputLabel} weight` : "Actual weight"}
                ref={weightRef}
                type="number"
                inputMode="decimal"
                value={weightInputValue}
                onChange={(e) => onWeightChange(e.target.value)}
                onBlur={() => setEditingField(null)}
                autoFocus
                className="w-20 text-base font-semibold py-0.5 px-1"
              />
              <span className="text-sm text-[#8e8e93]">{units}</span>
            </div>
          ) : (
            <div
              className={`font-semibold text-base ${isActive && !isCompleted ? 'underline decoration-dotted decoration-[#48484a] underline-offset-2' : ''} ${isWeightEdited ? 'text-[var(--color-orange)]' : ''}`}
              onClick={startEditWeight}
            >
              {displayWeight > 0 ? `${displayWeight} ${units}` : 'Bar'}
            </div>
          )}
          {showPlates && displayWeight > barbellWeight(units) && <PlateBreakdown weight={displayWeight} units={units} />}
        </div>

        {/* Reps display: tap to edit */}
        {!set.isAMRAP && editingField === 'reps' ? (
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <input
              aria-label={inputLabel ? `${inputLabel} reps` : "Set reps"}
              ref={repsRef}
              type="number"
              inputMode="numeric"
              value={repsInputValue}
              onChange={(e) => onRepsChange(e.target.value)}
              onBlur={() => setEditingField(null)}
              autoFocus
              className="w-14 text-center text-base py-0.5 px-1"
            />
            <span className="text-sm text-[#8e8e93]">reps</span>
          </div>
        ) : !set.isAMRAP ? (
          <span
            className={`text-base ${isCompleted ? 'text-[#8e8e93]' : ''} ${isActive && !isCompleted ? 'underline decoration-dotted decoration-[#48484a] underline-offset-2' : ''} ${isRepsEdited ? 'text-[var(--color-orange)]' : ''}`}
            onClick={startEditReps}
          >
            {displayReps} reps
          </span>
        ) : null}

        {set.isAMRAP && isCompleted && <span className="text-base font-bold text-[var(--color-green)]">{amrapReps} reps</span>}
        {set.isAMRAP && !isActive && !isCompleted && (
          <span className="text-base">
            {set.repRangeMin !== undefined && set.repRangeMax !== undefined
              ? `${set.repRangeMin}-${set.repRangeMax} reps`
              : `${set.targetReps}+ reps`}
          </span>
        )}
      </div>
      {set.isAMRAP && set.repRangeMin !== undefined && set.repRangeMax !== undefined && isActive && !isCompleted && (
        <div className="ml-10 mt-0.5 text-xs text-[#8e8e93]">
          Target: {set.repRangeMin}-{set.repRangeMax} reps · stop at RPE 8 (2 RIR)
        </div>
      )}

      {(isWeightEdited || isRepsEdited || (set.isAMRAP && (isCompleted || (isActive && set.repRangeMin == null)))) &&
        <p className="ml-10 text-sm text-[#aeaeb2]">Planned {prescribedDisplayWeight} {units} × {set.repRangeMin != null ? `${set.repRangeMin}–${set.repRangeMax}` : `${set.targetReps}${set.isAMRAP ? '+' : ''}`}</p>}
      {/* AMRAP stepper */}
      {set.isAMRAP && isActive && !isCompleted && (
        <div className="mt-3 ml-10 space-y-2" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center gap-3">
            <span className="text-sm text-[#8e8e93]">Reps:</span>
            <button
              onClick={() => setAmrapReps(Math.max(0, amrapReps - 1))}
              className="w-10 h-10 rounded-lg bg-[#38383a] text-center text-lg leading-10"
            >
              −
            </button>
            <input aria-label="Actual reps" type="number" inputMode="numeric" placeholder="–"
              value={amrapReps || ''} onChange={e => setAmrapReps(Number(e.target.value))}
              className="text-xl font-bold tabular-nums w-14 text-center" />
            <button
              onClick={() => setAmrapReps(amrapReps + 1)}
              className="w-10 h-10 rounded-lg bg-[#38383a] text-center text-lg leading-10"
            >
              +
            </button>

            {prTarget !== null && (
              <span className="text-xs text-[#8e8e93] ml-2">
                {prTarget}+ to beat PR ({Math.round(bestE1RM!)} {units})
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
