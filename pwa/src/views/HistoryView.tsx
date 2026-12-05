import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, Outlet, useParams } from 'react-router-dom'
import { useStore } from '../store'
import { liftDisplayName, liftFromDay, type SetLog, type Units, type WorkoutSession } from '../types'
import { sessionWeekLabel } from '../logic/deload'
import { topMainSet } from '../logic/analysis'
import { change, matchSets, result, setLabel, target, workoutType } from '../logic/history'

function liftName(raw: number) {
  const lift = liftFromDay(raw)
  return lift ? liftDisplayName(lift) : 'No main lift'
}

function title(s: WorkoutSession) {
  return sessionWeekLabel(s) + ': ' + (s.dayLabel ?? liftName(s.liftRawValue))
}

const date = (s: WorkoutSession) => new Date(s.date).toLocaleDateString()
const control = 'min-w-0 bg-[#2c2c2e] rounded-lg px-2 min-h-11'

export default function HistoryView() {
  const sessions = useStore(s => s.sessions)
  const logs = useStore(s => s.setLogs)
  const units = useStore(s => s.profile?.units ?? 'lbs')
  const { sessionId } = useParams()
  const [lift, setLift] = useState('')
  const [cycle, setCycle] = useState('')
  const [selected, select] = useState<string[]>([])
  const [comparing, compare] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const position = useRef(0)
  const listing = !sessionId && !comparing

  useLayoutEffect(() => {
    const scroller = root.current!.closest('.overflow-y-auto')!
    scroller.scrollTop = listing ? position.current : 0
    if (!listing) return
    const remember = () => { position.current = scroller.scrollTop }
    scroller.addEventListener('scroll', remember)
    return () => scroller.removeEventListener('scroll', remember)
  }, [listing, sessionId])

  const bySession = useMemo(() => {
    const map = new Map<string, SetLog[]>()
    for (const log of logs) {
      const group = map.get(log.sessionId) ?? []
      group.push(log)
      map.set(log.sessionId, group)
    }
    return map
  }, [logs])
  const sorted = useMemo(() => [...sessions].sort((a,b) => b.date.localeCompare(a.date)), [sessions])
  const filtered = sorted.filter(s => (!lift || lift === String(s.liftRawValue)) && (!cycle || cycle === String(s.cycleNumber)))
  const pair = sorted.filter(s => selected.includes(s.id)).reverse()
  function clear() {
    select([])
    compare(false)
  }

  if (sessionId) return <div ref={root}><Outlet /></div>
  if (comparing && pair.length === 2) return <div ref={root} className="p-4 space-y-3">
    <div className="flex justify-between text-sm text-[#70b4ff]">
      <button className="min-h-11" onClick={() => compare(false)}>← History</button>
      <button onClick={clear}>Clear comparison</button>
    </div>
    <Comparison sessions={pair} logs={bySession} units={units} />
  </div>

  return <div ref={root} className="p-4 space-y-2">
    <h1 className="text-xl font-bold">History</h1>
    {!sessions.length ? <p>No workouts yet. Complete a workout to see it here.</p> : <>
      <div className="grid grid-cols-[3fr_2fr_auto] gap-2">
        <select className={control} aria-label="Lift" value={lift} onChange={e => setLift(e.target.value)}>
          <option value="">All lifts</option>
          {[1,2,3,4,0].map(n => <option key={n} value={n}>{liftName(n)}</option>)}
        </select>
        <select className={control} aria-label="Cycle" value={cycle} onChange={e => setCycle(e.target.value)}>
          <option value="">All cycles</option>
          {[...new Set(sorted.map(s => s.cycleNumber))].sort((a,b) => b-a).map(n => <option key={n} value={n}>Cycle {n}</option>)}
        </select>
        <button className="text-sm text-[#70b4ff]" onClick={() => { setLift(''); setCycle('') }}>Reset</button>
      </div>
      <div className="sticky top-0 z-10 flex items-center justify-between bg-[#0a0a0a] py-1 text-sm min-h-13">
        {pair.length ? <>
          <button className="text-[#70b4ff] min-h-11" onClick={clear}>Clear selection</button>
          <button disabled={pair.length < 2} className="rounded-lg px-3 min-h-11 bg-[#075dbb] disabled:bg-[#38383a]" onClick={() => compare(true)}>Compare ({pair.length}/2)</button>
        </> : <span className="text-[#aeaeb2]">Select two workouts to compare</span>}
      </div>
      {!filtered.length && <p>No matching workouts. Reset the filters to see all workouts.</p>}
      {filtered.map(s => {
        const top = topMainSet((bySession.get(s.id) ?? []).filter(l => l.isAMRAP && !l.isWarmup))
        const checked = selected.includes(s.id)
        return <div key={s.id} className={`flex rounded-xl bg-[#1c1c1e] ${checked ? 'ring-1 ring-[#70b4ff]' : ''}`}>
          <Link className="flex-1 min-w-0 p-3 space-y-1 [overflow-wrap:anywhere]" to={`/history/${s.id}`}>
            <div className="font-semibold text-sm">{title(s)}</div>
            <div className="text-xs text-[#aeaeb2]">{date(s)} · Cycle {s.cycleNumber} · {Math.floor(s.durationSeconds/60)}:{String(s.durationSeconds%60).padStart(2,'0')}</div>
            {top ? <>
              <div className="tabular-nums font-semibold"><span className="text-xs text-[#70b4ff]">{setLabel(top)} </span>{result(top, units)}</div>
              {target(top) && <div className="text-xs text-[#aeaeb2]">{target(top)}</div>}
            </> : <div className="text-sm text-[#aeaeb2]">{s.liftRawValue ? 'No top set recorded' : 'No main lift'}</div>}
          </Link>
          <label className="w-12 grid place-items-center">
            <input type="checkbox" className="size-5" aria-label={`Compare ${title(s)} on ${date(s)}`}
              checked={checked} disabled={!checked && pair.length === 2}
              onChange={() => select(checked ? selected.filter(id => id !== s.id) : [...selected, s.id])} />
          </label>
        </div>
      })}
    </>}
  </div>
}

function Comparison({ sessions, logs, units }: { sessions: WorkoutSession[]; logs: Map<string, SetLog[]>; units: Units }) {
  const [a,b] = sessions
  const type = (s: WorkoutSession) => workoutType(s, logs.get(s.id) ?? [])
  const same = type(a) === type(b)
  const groups = matchSets(logs.get(a.id) ?? [], logs.get(b.id) ?? [])
  const columns = 'grid grid-cols-2 gap-3 [overflow-wrap:anywhere]'
  return <>
    <h1 className="text-xl font-bold">Workout comparison</h1>
    <div className={columns + ' px-3 text-sm'}>
      {sessions.map(s => <div key={s.id}>
        <strong>{title(s)}</strong>
        <div>Cycle {s.cycleNumber}</div>
        <div className="text-[#aeaeb2]">{type(s)}</div>
      </div>)}
    </div>
    {!same && <p className="text-sm text-amber-200">Workout type or recorded details differ. Changes aren’t calculated.</p>}
    <div className={columns + ' sticky top-0 bg-[#0a0a0a] p-3 text-sm text-[#70b4ff]'}>
      <div>Earlier · {date(a)}</div><div>Later · {date(b)}</div>
    </div>
    {!groups.length && <p>No sets recorded</p>}
    {groups.map(({exercise, rows}) => <section key={exercise} className="rounded-xl bg-[#1c1c1e] px-3 divide-y divide-[#38383a] [overflow-wrap:anywhere]">
      <h2 className="py-3 font-semibold">{exercise}</h2>
      {rows.map(([key,pair]) => <div key={key} className="py-2 tabular-nums">
        <div className="flex justify-between text-xs mb-1 text-[#aeaeb2]">
          {setLabel(pair[0][0] ?? pair[1][0])}
          <span className="text-[#70b4ff]">{change(pair, units, same)}</span>
        </div>
        <div className={columns + ' text-sm'}>
          {pair.map((side,i) => <div key={i}>
            {side.length ? side.map(log => <div key={log.id}>
              {result(log, units)}
              <div className="text-xs text-[#aeaeb2]">{target(log)}</div>
            </div>) : <span className="text-[#aeaeb2]">Not recorded</span>}
          </div>)}
        </div>
      </div>)}
    </section>)}
  </>
}
