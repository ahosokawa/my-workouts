import ProgramPicker from '../components/ProgramPicker'
import { useState, useEffect, useRef } from 'react'
import { useStore } from '../store'
import { MainLift, MAIN_LIFTS, ProgramType, liftDisplayName, liftFromDay, isCycleStart, DEFAULT_DAY_ORDER, toDisplayWeight, toStorageLbs, displayRound } from '../types'
import type { ProgramType as ProgramTypeT } from '../types'
import { roundWeight } from '../logic/calculator'
import { usesTopSetEngine, dayLabel, programLabel } from '../logic/programs'
import { DEFAULT_DELOAD_CADENCE_WEEKS } from '../logic/deloadTriggers'
import DayOrderEditor from '../components/DayOrderEditor'
import { requestNotificationPermission } from '../notifications'
import { pushFiles, errorMessage } from '../logic/driveSync'
import { syncOnce, buildSyncFiles } from '../logic/syncManager'
import { bridgeScript, generateSecret, isBridgeUrl } from '../logic/bridgeScript'
import { ANALYSIS_FILENAME, DRIVE_FOLDER, SET_LOG_FILENAME } from '../logic/driveFiles'
import { downloadJSON, backupFilename } from '../logic/download'
import { getStorageHealth, formatBytes } from '../logic/storageHealth'
import type { StorageHealth } from '../logic/storageHealth'

// The setup secret must survive the trip to script.google.com and back (iOS
// may evict a backgrounded PWA), so it waits in localStorage until connected.
const PENDING_SECRET_KEY = 'my-workouts:pending-bridge-secret'

function loadPendingSecret(): string | null {
  try {
    return localStorage.getItem(PENDING_SECRET_KEY)
  } catch {
    return null
  }
}

function savePendingSecret(secret: string | null): void {
  try {
    if (secret) localStorage.setItem(PENDING_SECRET_KEY, secret)
    else localStorage.removeItem(PENDING_SECRET_KEY)
  } catch {
    // ignore: the secret still lives in component state for this session
  }
}

const CLAUDE_INSTRUCTIONS = `My workout tracking data syncs automatically to my Google Drive, folder "${DRIVE_FOLDER}". Read ${ANALYSIS_FILENAME} there first (program, training maxes, weekly summary, exercise progression, sessions). Use ${SET_LOG_FILENAME} for set-level questions. Always re-read the files at the start of an analysis; they update after every change.`

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export default function SettingsView() {
  const profile = useStore((s) => s.profile)
  const updateProfile = useStore((s) => s.updateProfile)
  const recalculateTMs = useStore((s) => s.recalculateTMs)
  const resetAll = useStore((s) => s.resetAll)
  const exportData = useStore((s) => s.exportData)
  const importData = useStore((s) => s.importData)
  const restNotifyEnabled = useStore((s) => s.restNotifyEnabled)
  const restNotifyMinutes = useStore((s) => s.restNotifyMinutes)
  const setRestNotifyEnabled = useStore((s) => s.setRestNotifyEnabled)
  const setRestNotifyMinutes = useStore((s) => s.setRestNotifyMinutes)
  const cloudSync = useStore((s) => s.cloudSync)
  const setCloudSync = useStore((s) => s.setCloudSync)
  const switchProgram = useStore((s) => s.switchProgram)
  const resetCycle = useStore((s) => s.resetCycle)
  const workoutActive = useStore((s) => s.activeWorkout.isActive)

  const [isEditing, setIsEditing] = useState(false)
  const [editRMs, setEditRMs] = useState({ squat: '', bench: '', deadlift: '', press: '' })
  const [manualWeight, setManualWeight] = useState('')
  const [showResetCycle, setShowResetCycle] = useState(false)
  const [showEndCycle, setShowEndCycle] = useState(false)
  const [showResetAll, setShowResetAll] = useState(false)
  const [showImportAlert, setShowImportAlert] = useState(false)
  const [importJson, setImportJson] = useState('')
  const [importStatus, setImportStatus] = useState<'idle' | 'success' | 'error'>('idle')
  const [showCloudSetup, setShowCloudSetup] = useState(false)
  const [pendingSecret, setPendingSecret] = useState<string | null>(null)
  const [copied, setCopied] = useState<null | 'script' | 'claude'>(null)
  const [scriptFallback, setScriptFallback] = useState<string | null>(null)
  const [urlInput, setUrlInput] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [setupError, setSetupError] = useState<string | null>(null)
  const [syncingNow, setSyncingNow] = useState(false)
  const [showDisableSync, setShowDisableSync] = useState(false)
  const [pendingProgram, setPendingProgram] = useState<ProgramTypeT | null>(null)
  const [storageHealth, setStorageHealth] = useState<StorageHealth | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    void getStorageHealth().then((health) => {
      if (!cancelled) setStorageHealth(health)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (profile?.bodyWeightLbs) {
      setManualWeight(String(displayRound(profile.bodyWeightLbs, profile.units ?? 'lbs')))
    }
  }, [profile?.bodyWeightLbs, profile?.units])

  if (!profile) return null

  const units = profile.units ?? 'lbs'
  const requireRir = profile.requireRir !== false
  const isTopSetProgram = usesTopSetEngine(profile.programType ?? ProgramType.FiveThreeOne)
  const dayOrder = profile.dayOrder ?? DEFAULT_DAY_ORDER
  // Day order may only be changed at a cycle boundary (week 1 / day 1, no active
  // workout). Reordering mid-cycle would skew which lifts the cycle evaluates.
  const canReorderDays = isCycleStart(profile) && !workoutActive
  const tmMap: Record<number, number> = {
    [MainLift.Squat]: displayRound(profile.squatTM, units),
    [MainLift.BenchPress]: displayRound(profile.benchTM, units),
    [MainLift.Deadlift]: displayRound(profile.deadliftTM, units),
    [MainLift.ShoulderPress]: displayRound(profile.pressTM, units),
  }

  const rmMap: Record<number, number> = {
    [MainLift.Squat]: displayRound(profile.squatOneRepMax, units),
    [MainLift.BenchPress]: displayRound(profile.benchOneRepMax, units),
    [MainLift.Deadlift]: displayRound(profile.deadliftOneRepMax, units),
    [MainLift.ShoulderPress]: displayRound(profile.pressOneRepMax, units),
  }

  const editKeys: Record<number, keyof typeof editRMs> = {
    [MainLift.Squat]: 'squat',
    [MainLift.BenchPress]: 'bench',
    [MainLift.Deadlift]: 'deadlift',
    [MainLift.ShoulderPress]: 'press',
  }

  function startEditing() {
    setEditRMs({
      squat: String(displayRound(profile!.squatOneRepMax, units)),
      bench: String(displayRound(profile!.benchOneRepMax, units)),
      deadlift: String(displayRound(profile!.deadliftOneRepMax, units)),
      press: String(displayRound(profile!.pressOneRepMax, units)),
    })
    setIsEditing(true)
  }

  function saveEdits() {
    const s = Number(editRMs.squat)
    const b = Number(editRMs.bench)
    const d = Number(editRMs.deadlift)
    const p = Number(editRMs.press)
    const updates: Partial<typeof profile> = {}
    if (s > 0) updates.squatOneRepMax = toStorageLbs(s, units)
    if (b > 0) updates.benchOneRepMax = toStorageLbs(b, units)
    if (d > 0) updates.deadliftOneRepMax = toStorageLbs(d, units)
    if (p > 0) updates.pressOneRepMax = toStorageLbs(p, units)
    updateProfile(updates)
    recalculateTMs()
    setIsEditing(false)
  }

  function handleSaveWeight() {
    const w = Number(manualWeight)
    if (w > 0) {
      updateProfile({ bodyWeightLbs: toStorageLbs(w, units), bodyWeightLastUpdated: new Date().toISOString() })
    }
  }

  function handleResetCycle() {
    resetCycle()
    setShowResetCycle(false)
  }

  function handleEndCycle() {
    updateProfile({ isCycleComplete: true })
    setShowEndCycle(false)
  }

  function handleResetAll() {
    resetAll()
    setShowResetAll(false)
  }

  const liftDay = (day: number) => {
    const pt = profile?.programType ?? ProgramType.FiveThreeOne
    if (usesTopSetEngine(pt)) return dayLabel(pt, day)
    const lift = liftFromDay(day, dayOrder)
    return lift ? liftDisplayName(lift) : 'Unknown'
  }

  function handleProgramSwitch() {
    if (!pendingProgram) return
    switchProgram(pendingProgram)
    setPendingProgram(null)
  }

  async function handleShareBackup() {
    const json = exportData()
    const filename = backupFilename()
    const file = new File([json], filename, { type: 'application/json' })
    const shareData = { files: [file], title: 'My Workouts Backup' }
    if (typeof navigator.canShare === 'function' && navigator.canShare(shareData)) {
      try {
        await navigator.share(shareData)
        return
      } catch {
        // User cancelled or share failed — fall through to download fallback
      }
    }
    downloadJSON(json, filename)
  }

  async function handleCopyScript() {
    const secret = pendingSecret ?? loadPendingSecret() ?? generateSecret()
    setPendingSecret(secret)
    savePendingSecret(secret)
    const script = bridgeScript(secret)
    if (await copyText(script)) {
      setScriptFallback(null)
      setCopied('script')
    } else {
      setScriptFallback(script)
    }
  }

  async function handleCopyClaude() {
    if (await copyText(CLAUDE_INSTRUCTIONS)) setCopied('claude')
  }

  async function handleConnect() {
    const url = urlInput.trim()
    const secret = pendingSecret ?? loadPendingSecret()
    if (!secret) {
      setSetupError('Copy the setup script first (step 1), deploy it, then paste the URL.')
      return
    }
    if (!isBridgeUrl(url)) {
      setSetupError("That doesn't look like a web app URL. It should end in /exec.")
      return
    }
    setConnecting(true)
    setSetupError(null)
    // The first write doubles as the connection test.
    const now = new Date().toISOString()
    const result = await pushFiles(url, secret, buildSyncFiles(useStore.getState()))
    setConnecting(false)
    if (!result.ok) {
      setSetupError(errorMessage(result.error))
      return
    }
    setCloudSync({
      enabled: true,
      bridgeUrl: url,
      secret,
      lastSyncAt: now,
      lastError: null,
    })
    savePendingSecret(null)
    setPendingSecret(null)
    setUrlInput('')
    setCopied(null)
    setShowCloudSetup(false)
  }

  async function handleSyncNow() {
    setSyncingNow(true)
    try {
      await syncOnce(useStore)
    } finally {
      setSyncingNow(false)
    }
  }

  function handleDisableSync() {
    setCloudSync(null)
    setShowDisableSync(false)
  }

  return (
    <div className="p-4 pb-4 space-y-6">
      <h1 className="text-xl font-bold">Settings</h1>

      {/* Units */}
      <Section title="Units">
        <div className="flex items-center justify-between py-2">
          <span className="text-sm">Weight Units</span>
          <div className="flex gap-1">
            {(['lbs', 'kg'] as const).map((u) => (
              <button
                key={u}
                onClick={() => { if (u !== units) updateProfile({ units: u }) }}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  units === u
                    ? 'bg-[var(--color-accent)] text-white'
                    : 'bg-[#38383a] text-[#8e8e93]'
                }`}
              >
                {u}
              </button>
            ))}
          </div>
        </div>
      </Section>

      <Section title="Workout logging">
        <button
          role="switch"
          aria-checked={requireRir}
          aria-describedby="rir-setting-help"
          onClick={() => updateProfile({ requireRir: !requireRir })}
          className="flex w-full items-center justify-between gap-3 py-2 text-left text-sm"
        >
          Require reps in reserve
          <span className={`w-11 h-6 rounded-full p-0.5 shrink-0 ${requireRir ? 'bg-[var(--color-green)]' : 'bg-[#38383a]'}`}>
            <span className={`block bg-white rounded-full w-5 h-5 transition-transform ${requireRir ? 'translate-x-5' : ''}`} />
          </span>
        </button>
        <p id="rir-setting-help" className="pb-2 text-xs text-[#8e8e93]">Choose a rating before checking off a set that tracks RIR.</p>
      </Section>

      {/* Program */}
      <Section title="Program">
        <ProgramPicker compact value={profile.programType ?? ProgramType.FiveThreeOne}
          disabled={workoutActive} onChange={(program) => {
            if (!workoutActive && program !== (profile.programType ?? ProgramType.FiveThreeOne)) setPendingProgram(program)
          }} />
        {workoutActive && (
          <p className="text-xs text-[#8e8e93] pb-2">Finish your active workout before switching programs.</p>
        )}
      </Section>

      {/* Day Order (5/3/1 only — hypertrophy days have fixed focus semantics).
          Editable only at a cycle boundary; otherwise set it on the cycle-completion screen. */}
      {!isTopSetProgram && (
        <DayOrderEditor
          dayOrder={dayOrder}
          onChange={(next) => updateProfile({ dayOrder: next })}
          disabled={!canReorderDays}
          note={
            workoutActive
              ? 'Finish your active workout before reordering.'
              : 'Day order can only be changed at the start of a cycle. Adjust it when setting up your next cycle.'
          }
        />
      )}

      {/* Current Cycle */}
      <Section title="Current Cycle">
        <Row label="Cycle" value={String(profile.cycleNumber)} />
        <Row label="Week" value={`${profile.currentWeek} of ${profile.cycleWeeks ?? 3}`} />
        <Row label="Day" value={`${profile.currentDay} – ${liftDay(profile.currentDay)}`} />
      </Section>

      {/* Deload */}
      <Section title="Deload">
        <Row
          label="Last deload"
          value={profile.lastDeloadEndedAt ? formatRelative(profile.lastDeloadEndedAt) : 'Never'}
        />
        <div className="flex items-center justify-between py-2">
          <span className="text-sm">Suggest a deload every</span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => updateProfile({ deloadCadenceWeeks: Math.max(3, (profile.deloadCadenceWeeks ?? DEFAULT_DELOAD_CADENCE_WEEKS) - 1) })}
              className="w-8 h-8 rounded-lg bg-[#38383a] text-base font-semibold"
            >
              −
            </button>
            <span className="text-sm tabular-nums w-16 text-center">
              {profile.deloadCadenceWeeks ?? DEFAULT_DELOAD_CADENCE_WEEKS} wks
            </span>
            <button
              onClick={() => updateProfile({ deloadCadenceWeeks: Math.min(12, (profile.deloadCadenceWeeks ?? DEFAULT_DELOAD_CADENCE_WEEKS) + 1) })}
              className="w-8 h-8 rounded-lg bg-[#38383a] text-base font-semibold"
            >
              +
            </button>
          </div>
        </div>
      </Section>

      {/* Body Weight & Sex */}
      <Section title="Body Weight">
        {profile.bodyWeightLbs != null && profile.bodyWeightLbs > 0 && (
          <Row label="Current Weight" value={`${toDisplayWeight(profile.bodyWeightLbs, units).toFixed(1)} ${units}`} />
        )}
        <div className="flex items-center gap-2 py-2">
          <span className="text-sm text-[#8e8e93] shrink-0">Manual Entry</span>
          <div className="flex-1" />
          <input
            type="number"
            inputMode="decimal"
            placeholder={units}
            value={manualWeight}
            onChange={(e) => setManualWeight(e.target.value)}
            className="w-20 text-right text-sm"
          />
          <button
            onClick={handleSaveWeight}
            disabled={!(Number(manualWeight) > 0)}
            className="text-sm text-[var(--color-accent)] disabled:opacity-40"
          >
            Save
          </button>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-sm">Sex (Wilks)</span>
          <div className="flex gap-1">
            {(['male', 'female'] as const).map((s) => (
              <button
                key={s}
                onClick={() => { if (s !== (profile.sex ?? 'male')) updateProfile({ sex: s }) }}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  (profile.sex ?? 'male') === s
                    ? 'bg-[var(--color-accent)] text-white'
                    : 'bg-[#38383a] text-[#8e8e93]'
                }`}
              >
                {s.charAt(0).toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </Section>

      {/* Rest Timer Notification */}
      <Section title="Rest Timer Notification">
        <div className="flex items-center justify-between py-2">
          <span className="text-sm">Notify when resting too long</span>
          <button
            onClick={async () => {
              if (!restNotifyEnabled) {
                const granted = await requestNotificationPermission()
                if (granted) setRestNotifyEnabled(true)
              } else {
                setRestNotifyEnabled(false)
              }
            }}
            className={`relative w-12 h-7 rounded-full transition-colors ${restNotifyEnabled ? 'bg-[var(--color-green)]' : 'bg-[#38383a]'}`}
          >
            <span className={`absolute top-[2px] left-[2px] w-6 h-6 rounded-full bg-white transition-transform ${restNotifyEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
          </button>
        </div>
        {restNotifyEnabled && (
          <div className="flex items-center justify-between py-2">
            <span className="text-sm">Notify after</span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setRestNotifyMinutes(Math.max(1, restNotifyMinutes - 1))}
                className="w-8 h-8 rounded-lg bg-[#38383a] text-base font-semibold"
              >
                −
              </button>
              <span className="text-sm tabular-nums w-16 text-center">{restNotifyMinutes} min</span>
              <button
                onClick={() => setRestNotifyMinutes(Math.min(10, restNotifyMinutes + 1))}
                className="w-8 h-8 rounded-lg bg-[#38383a] text-base font-semibold"
              >
                +
              </button>
            </div>
          </div>
        )}
      </Section>

      {/* Training Maxes */}
      <Section
        title="Training Maxes"
        trailing={
          <button onClick={isEditing ? saveEdits : startEditing} className="text-sm text-[var(--color-accent)]">
            {isEditing ? 'Save' : 'Edit'}
          </button>
        }
      >
        {isEditing && (
          <div className="py-2">
            <div className="text-xs text-[#8e8e93] mb-2">TM Percentage</div>
            <div className="flex gap-2">
              {([85, 90] as const).map((pct) => (
                <button
                  key={pct}
                  onClick={() => { if (pct !== (profile.tmPercentage ?? 90)) updateProfile({ tmPercentage: pct }) }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    (profile.tmPercentage ?? 90) === pct
                      ? 'bg-[var(--color-accent)] text-white'
                      : 'bg-[#38383a] text-[#8e8e93]'
                  }`}
                >
                  {pct}%
                </button>
              ))}
            </div>
          </div>
        )}
        {MAIN_LIFTS.map((lift) => {
          const key = editKeys[lift]
          const tmPct = (profile.tmPercentage ?? 90) / 100
          if (isEditing) {
            const val = editRMs[key]
            const num = Number(val)
            const newTM = num > 0 ? roundWeight(num * tmPct, units) : tmMap[lift]
            return (
              <div key={lift} className="py-2">
                <div className="font-medium text-sm mb-1">{liftDisplayName(lift)}</div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[#8e8e93]">1RM:</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    value={val}
                    onChange={(e) => setEditRMs((p) => ({ ...p, [key]: e.target.value }))}
                    className="flex-1 text-sm"
                  />
                  <span className="text-xs text-[#8e8e93]">{units}</span>
                </div>
                {num > 0 && (
                  <div className={`text-xs mt-1 ${newTM !== tmMap[lift] ? 'text-[var(--color-accent)]' : 'text-[#8e8e93]'}`}>
                    TM: {tmMap[lift]} → {newTM} {units}
                  </div>
                )}
              </div>
            )
          }
          return (
            <div key={lift} className="flex items-center justify-between py-2">
              <div>
                <div className="font-medium text-sm">{liftDisplayName(lift)}</div>
                <div className="text-xs text-[#8e8e93]">1RM: {Math.round(rmMap[lift])} {units}</div>
              </div>
              <div className="text-base font-bold text-[var(--color-accent)]">{tmMap[lift]} {units}</div>
            </div>
          )
        })}
      </Section>

      {/* Data Backup */}
      <Section title="Data Backup">
        <button
          onClick={handleShareBackup}
          className="w-full text-left py-2 text-sm text-[var(--color-accent)]"
        >
          Share Backup
        </button>
        <button
          onClick={() => downloadJSON(exportData(), backupFilename())}
          className="w-full text-left py-2 text-sm text-[var(--color-accent)]"
        >
          Export Backup (JSON)
        </button>
        <button
          onClick={() => fileInputRef.current?.click()}
          className="w-full text-left py-2 text-sm text-[var(--color-accent)]"
        >
          Import Backup
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (!file) return
            const reader = new FileReader()
            reader.onload = () => {
              setImportJson(reader.result as string)
              setShowImportAlert(true)
            }
            reader.readAsText(file)
            e.target.value = ''
          }}
        />
        {importStatus === 'success' && (
          <div className="py-2 text-sm text-[var(--color-green)]">Import successful!</div>
        )}
        {importStatus === 'error' && (
          <div className="py-2 text-sm text-[var(--color-red)]">Import failed. Invalid backup file.</div>
        )}
        {storageHealth && (
          <div className="py-2 text-xs text-[#8e8e93] space-y-1">
            {storageHealth.appBytes !== null && (
              <div>
                App data: {formatBytes(storageHealth.appBytes)}
                {storageHealth.quota !== null && storageHealth.usage !== null && (
                  <> · {formatBytes(storageHealth.usage)} of {formatBytes(storageHealth.quota)} origin quota used</>
                )}
              </div>
            )}
            <div>
              Persistent storage:{' '}
              {storageHealth.persisted === null
                ? 'Unsupported'
                : storageHealth.persisted
                  ? 'On'
                  : 'Not granted'}
            </div>
          </div>
        )}
      </Section>

      {/* Cloud Sync (Google Drive) */}
      <Section title="Google Drive Sync">
        {!cloudSync?.enabled && !showCloudSetup && (
          <>
            <button
              onClick={() => { setShowCloudSetup(true); setSetupError(null) }}
              className="w-full text-left py-2 text-sm text-[var(--color-accent)]"
            >
              Set Up Google Drive Sync
            </button>
            <div className="py-2 text-xs text-[#8e8e93]">
              Auto-saves your data to a “{DRIVE_FOLDER}” folder in your Google Drive whenever it changes, in a format Claude can read for analysis.
            </div>
          </>
        )}

        {!cloudSync?.enabled && showCloudSetup && (
          <div className="py-2 space-y-4">
            <div className="space-y-2">
              <div className="text-sm">1. Copy the setup script</div>
              <button
                onClick={handleCopyScript}
                className="w-full py-2 rounded-lg bg-[#38383a] text-sm"
              >
                {copied === 'script' ? 'Copied ✓' : 'Copy Setup Script'}
              </button>
              {scriptFallback && (
                <>
                  <div className="text-xs text-[#8e8e93]">Couldn&apos;t copy automatically. Select all and copy:</div>
                  <textarea
                    readOnly
                    value={scriptFallback}
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full h-32 text-xs font-mono"
                  />
                </>
              )}
            </div>
            <div className="space-y-2">
              <div className="text-sm">2. Deploy it</div>
              <div className="text-xs text-[#8e8e93]">
                Open{' '}
                <a
                  href="https://script.google.com/home/projects/create"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--color-accent)] underline"
                >
                  a new Apps Script project
                </a>
                , replace the editor contents with the script, and save. Then Deploy → New deployment → Web app, set Execute as <span className="text-white">Me</span> and Who has access <span className="text-white">Anyone</span>, authorize, and copy the web app URL.
              </div>
            </div>
            <div className="space-y-2">
              <div className="text-sm">3. Paste the web app URL</div>
              <input
                type="url"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="https://script.google.com/macros/s/…/exec"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                disabled={connecting}
                className="w-full text-sm"
              />
            </div>
            {setupError && (
              <div className="text-xs text-[var(--color-red)]">{setupError}</div>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => { setShowCloudSetup(false); setUrlInput(''); setSetupError(null) }}
                disabled={connecting}
                className="flex-1 py-2 rounded-lg bg-[#38383a] text-sm disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleConnect}
                disabled={connecting || !urlInput.trim()}
                className="flex-1 py-2 rounded-lg bg-[var(--color-accent)] text-sm font-semibold text-white disabled:opacity-50"
              >
                {connecting ? 'Connecting…' : 'Connect'}
              </button>
            </div>
          </div>
        )}

        {cloudSync?.enabled && (
          <>
            <Row
              label="Status"
              value={
                cloudSync.lastError
                  ? 'Error'
                  : cloudSync.lastSyncAt
                    ? `Synced ${formatRelative(cloudSync.lastSyncAt)}`
                    : 'Not synced yet'
              }
            />
            {cloudSync.lastError && (
              <div className="py-2 text-xs text-[var(--color-red)]">{cloudSync.lastError}</div>
            )}
            <button
              onClick={handleSyncNow}
              disabled={syncingNow}
              className="w-full text-left py-2 text-sm text-[var(--color-accent)] disabled:opacity-50"
            >
              {syncingNow ? 'Syncing…' : 'Sync now'}
            </button>
            <button
              onClick={handleCopyClaude}
              className="w-full text-left py-2 text-sm text-[var(--color-accent)]"
            >
              {copied === 'claude' ? 'Copied ✓' : 'Copy instructions for Claude'}
            </button>
            <button
              onClick={() => setShowDisableSync(true)}
              className="w-full text-left py-2 text-sm text-[var(--color-red)]"
            >
              Disable sync
            </button>
          </>
        )}
      </Section>

      {/* Actions — cycle-position changes are blocked while a workout is in
          progress so they can't orphan or re-prescribe the active session. */}
      <Section title="Actions">
        <button
          onClick={() => setShowResetCycle(true)}
          disabled={workoutActive}
          className="w-full text-left py-2 text-sm text-[var(--color-orange)] disabled:opacity-50"
        >
          Reset Cycle to Week 1 Day 1
        </button>
        {!profile.isCycleComplete && (
          <button
            onClick={() => setShowEndCycle(true)}
            disabled={workoutActive}
            className="w-full text-left py-2 text-sm text-[var(--color-orange)] disabled:opacity-50"
          >
            End Cycle Early
          </button>
        )}
        {workoutActive && (
          <p className="text-xs text-[#8e8e93] pb-2">Finish your active workout first.</p>
        )}
        <button onClick={() => setShowResetAll(true)} className="w-full text-left py-2 text-sm text-[var(--color-red)]">
          Reset All Data
        </button>
      </Section>

      {/* Alerts */}
      {showResetCycle && (
        <Alert
          title="Reset Cycle?"
          message="This will reset your progress to Week 1, Day 1 without changing your training maxes."
          onConfirm={handleResetCycle}
          onCancel={() => setShowResetCycle(false)}
          confirmLabel="Reset"
          destructive
        />
      )}
      {showEndCycle && (
        <Alert
          title="End Cycle Early?"
          message="Cycle results will reflect only the workouts you've logged so far. Training maxes are not changed until you confirm them on the next screen."
          onConfirm={handleEndCycle}
          onCancel={() => setShowEndCycle(false)}
          confirmLabel="End Cycle"
        />
      )}
      {showResetAll && (
        <Alert
          title="Reset All Data?"
          message="This will delete all your data including workout history and personal records. You will need to set up your lifts again."
          onConfirm={handleResetAll}
          onCancel={() => setShowResetAll(false)}
          confirmLabel="Reset Everything"
          destructive
        />
      )}
      {showDisableSync && (
        <Alert
          title="Disable Drive Sync?"
          message="The files already in your Google Drive won't be deleted, but this device will forget the connection and auto-sync will stop."
          onConfirm={handleDisableSync}
          onCancel={() => setShowDisableSync(false)}
          confirmLabel="Disable"
          destructive
        />
      )}
      {showImportAlert && (
        <Alert
          title="Import Backup?"
          message="This will overwrite all your current data with the backup file. This cannot be undone."
          onConfirm={() => {
            try {
              importData(importJson)
              setImportStatus('success')
            } catch {
              setImportStatus('error')
            }
            setShowImportAlert(false)
            setImportJson('')
            setTimeout(() => setImportStatus('idle'), 3000)
          }}
          onCancel={() => { setShowImportAlert(false); setImportJson('') }}
          confirmLabel="Import"
          destructive
        />
      )}
      {pendingProgram && (
        <Alert
          title={`Switch to ${programLabel(pendingProgram)}?`}
          message="This will reset your cycle position and replace your day-by-day plan with the new program's defaults. Workout history is preserved."
          onConfirm={handleProgramSwitch}
          onCancel={() => setPendingProgram(null)}
          confirmLabel="Switch"
        />
      )}
    </div>
  )
}

// ============================================================
// Reusable Components
// ============================================================

function Section({ title, trailing, children }: { title: string; trailing?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-[#1c1c1e] rounded-xl overflow-hidden">
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <h2 className="text-xs uppercase tracking-wider text-[#8e8e93]">{title}</h2>
        {trailing}
      </div>
      <div className="px-4 pb-3 divide-y divide-[#38383a]">{children}</div>
    </div>
  )
}

function formatRelative(iso: string): string {
  const then = new Date(iso).getTime()
  const diff = Date.now() - then
  if (Number.isNaN(then) || diff < 0) return 'just now'
  const sec = Math.round(diff / 1000)
  if (sec < 60) return 'just now'
  const min = Math.round(sec / 60)
  if (min < 60) return `${min} min ago`
  const hr = Math.round(min / 60)
  if (hr < 24) return `${hr} hr ago`
  const day = Math.round(hr / 24)
  if (day < 7) return `${day} d ago`
  return new Date(iso).toLocaleDateString()
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-2">
      <span className="text-sm">{label}</span>
      <span className="text-sm text-[#8e8e93]">{value}</span>
    </div>
  )
}

function Alert({
  title,
  message,
  onConfirm,
  onCancel,
  confirmLabel,
  destructive,
}: {
  title: string
  message: string
  onConfirm: () => void
  onCancel: () => void
  confirmLabel: string
  destructive?: boolean
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onCancel}>
      <div className="bg-[#2c2c2e] rounded-2xl w-full max-w-xs p-6 text-center" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-semibold text-base mb-2">{title}</h3>
        <p className="text-sm text-[#8e8e93] mb-5">{message}</p>
        <div className="flex gap-3">
          <button onClick={onCancel} className="flex-1 py-2 rounded-lg bg-[#38383a] text-sm">
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className={`flex-1 py-2 rounded-lg text-sm font-semibold text-white ${destructive ? 'bg-[var(--color-red)]' : 'bg-[var(--color-accent)]'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
