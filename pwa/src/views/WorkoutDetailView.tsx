import { useParams, useNavigate } from 'react-router-dom'
import { useStore } from '../store'
import { liftDisplayName, liftFromDay, displayRound, isTopSetLog } from '../types'
import { barbellWeight } from '../logic/plates'
import { programLabel } from '../logic/programs'
import { useState } from 'react'
import { toDisplayWeight, toStorageLbs, type SetLog, type Units } from '../types'
import { getVariantConfig } from '../logic/variants'
import { sessionWeekLabel } from '../logic/deload'
import PlateBreakdown from '../components/PlateBreakdown'

export default function WorkoutDetailView() {
  const { sessionId } = useParams<{ sessionId: string }>()
  const profile = useStore((s) => s.profile)
  const sessions = useStore((s) => s.sessions)
  const allLogs = useStore((s) => s.setLogs)
  const [editing, edit] = useState<SetLog | null>(null)
  const navigate = useNavigate()
  const units = profile?.units ?? 'lbs'

  const session = sessions.find((s) => s.id === sessionId)
  if (!session) {
    return (
      <div className="p-6 text-center text-[#8e8e93]">
        Session not found.
        <button onClick={() => navigate('/history')} className="block mt-2 text-[var(--color-accent)]">
          Back to History
        </button>
      </div>
    )
  }

  const logs = allLogs.filter((l) => l.sessionId === session.id)
  const mainLogs = logs.filter((l) => l.isMainLift).sort((a, b) => a.setIndex - b.setIndex)
  const accessoryLogs = logs.filter((l) => !l.isMainLift)

  // Group accessories by exercise name
  const accGroups: Record<string, typeof accessoryLogs> = Object.create(null)
  for (const l of accessoryLogs) {
    if (!accGroups[l.exerciseName]) accGroups[l.exerciseName] = []
    accGroups[l.exerciseName].push(l)
  }

  const lift = liftFromDay(session.liftRawValue)
  const date = new Date(session.date)
  const mins = Math.floor(session.durationSeconds / 60)
  const secs = session.durationSeconds % 60

  return (
    <div className="p-4 space-y-4">
      {/* Back button */}
      <button onClick={() => navigate('/history')} className="text-sm text-[var(--color-accent)]">
        ← History
      </button>

      {/* Header */}
      <div className="bg-[#1c1c1e] rounded-xl p-4">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-bold">{sessionWeekLabel(session)}: {session.dayLabel ?? (lift ? liftDisplayName(lift) : 'Unknown')}</h1>
          <span className="text-xs px-1.5 py-0.5 rounded bg-[#2c2c2e] text-[#8e8e93]">
            {session.programType === 'upper_lower_chest_arms' ? programLabel(session.programType) : getVariantConfig(session.variant ?? 'fsl').shortLabel}
          </span>
        </div>
        <p className="text-xs text-[#8e8e93]">
          {date.toLocaleDateString()} · Cycle {session.cycleNumber} · {mins}:{String(secs).padStart(2, '0')}
        </p>
      </div>

      {[
        ...(mainLogs.length ? [[lift ? liftDisplayName(lift) : 'Main Lift', mainLogs] as const] : []),
        ...Object.entries(accGroups),
      ].map(([name, rows]) => (
        <section key={rows[0].id} className="bg-[#1c1c1e] rounded-xl p-4">
          <h2 className="text-xs uppercase tracking-wider text-[#aeaeb2]">{name}</h2>
          <div className="divide-y divide-[#38383a]">
            {rows.sort((a,b) => a.setIndex - b.setIndex).map(log => {
              const w = displayRound(log.weight, units)
              return <div key={log.id} className="flex items-center gap-3 py-2">
                <span aria-label={log.isCompleted ? 'Completed' : 'Incomplete'} className={log.isCompleted ? 'text-[var(--color-green)]' : 'text-[#aeaeb2]'}>
                  {log.isCompleted ? '✓' : '○'}
                </span>
                <div className="flex-1 min-w-0 text-sm">
                  <div className="text-[#aeaeb2]">{log.exerciseName !== name && log.exerciseName + ' · '}{setLabel(log)}</div>
                  {displayWeight(log, units)} {units} · {log.actualReps ?? log.targetReps} reps
                  {log.rir != null && ` · RIR ${log.rir === 3 ? '3+' : log.rir}`}
                  {log.isMainLift && w > barbellWeight(units) && <PlateBreakdown weight={w} units={units} />}
                </div>
                <button className="min-h-11 px-2 text-[var(--color-accent)]" onClick={() => edit(log)}>Edit</button>
              </div>
            })}
          </div>
        </section>
      ))}
      {editing?.sessionId === session.id && <SetEditor key={editing.id + units} log={editing} units={units} close={() => edit(null)} />}
    </div>
  )
}

function setLabel(log: SetLog) {
  if (log.isWarmup) return `Warm-up ${log.setIndex + (log.isMainLift ? 1 : 4)}`
  if (log.isAMRAP) return isTopSetLog(log) ? 'Top set' : 'AMRAP'
  return `Set ${log.setIndex + 1}`
}

function displayWeight(log: SetLog, units: Units) {
  return Number(toDisplayWeight(log.weight, units).toFixed(3))
}

function SetEditor({ log, units, close }: { log: SetLog; units: Units; close: () => void }) {
  const initial = displayWeight(log, units)
  const [weight, setWeight] = useState(String(initial))
  const [reps, setReps] = useState(String(log.actualReps ?? log.targetReps))
  const [completed, setCompleted] = useState(log.isCompleted)
  const [error, setError] = useState(false)
  const field = 'block w-full rounded-lg bg-[#1c1c1e] p-3 text-base'
  return <dialog ref={el => { if (el && !el.open) el.showModal() }} onCancel={close}
    aria-label="Edit set" className="m-auto w-[90%] max-w-sm max-h-[85dvh] rounded-2xl bg-[#2c2c2e] p-5 text-white backdrop:bg-black/60">
    <form className="space-y-4" onSubmit={e => {
      e.preventDefault()
      const value = Number(weight.replace(',', '.'))
      const lbs = value === initial ? log.weight : toStorageLbs(value, units)
      if (/^(?:\d+[.,]?\d*|[.,]\d+)$/.test(weight) && /^\d+$/.test(reps) &&
          useStore.getState().correctSet(log, lbs, Number(reps), completed)) close()
      else setError(true)
    }}>
      <h2 className="font-semibold">{log.exerciseName} · {setLabel(log)}</h2>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <label>Weight ({units})<input className={field} inputMode="decimal" value={weight} onChange={e => setWeight(e.target.value)} /></label>
        <label>Reps<input className={field} inputMode="numeric" value={reps} onChange={e => setReps(e.target.value)} /></label>
      </div>
      <label className="flex gap-3 items-center min-h-11"><input type="checkbox" checked={completed} onChange={e => setCompleted(e.target.checked)} />Completed</label>
      {(!log.isWarmup || log.isMainLift) && <p className="text-sm text-amber-200">This edit may affect future progression. Training maxes and decisions already applied stay unchanged.</p>}
      {error && <p role="alert" className="text-sm text-red-300">Enter a weight from 0 to {Math.floor(toDisplayWeight(10000, units))} {units} and 1–10000 whole reps. If the set changed, reopen it.</p>}
      <div className="flex gap-3">
        <button type="button" className="flex-1 rounded-lg bg-[#38383a] py-3" onClick={close}>Cancel</button>
        <button className="flex-1 rounded-lg bg-[var(--color-accent)] py-3 font-semibold">Save</button>
      </div>
    </form>
  </dialog>
}
