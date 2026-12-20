import { useEffect } from 'react'
import { TimerIcon } from './Icons'
import { useStore } from '../store'
import { useElapsedTimer } from '../hooks/useElapsedTimer'
import { scheduleRestNotification, cancelRestNotification } from '../notifications'

interface RestTimerProps {
  lastSetTime: number  // timestamp ms
  isSetInProgress?: boolean
  onCancel?: () => void
  onStart?: () => void
}

export default function RestTimer({ lastSetTime, isSetInProgress = false, onCancel, onStart }: RestTimerProps) {
  const elapsed = useElapsedTimer(true, lastSetTime)
  const notifyEnabled = useStore((s) => s.restNotifyEnabled)
  const notifyMinutes = useStore((s) => s.restNotifyMinutes)

  useEffect(() => {
    if (notifyEnabled && !isSetInProgress) {
      scheduleRestNotification(lastSetTime, notifyMinutes)
    }
    return () => cancelRestNotification()
  }, [lastSetTime, notifyEnabled, notifyMinutes, isSetInProgress])

  const minutes = Math.floor(elapsed / 60)
  const seconds = elapsed % 60

  return (
    <div className="sticky top-0 z-30 -mx-4 px-4 py-2.5 bg-[#0a0a0a]/95 backdrop-blur-sm border-b border-[#38383a]">
      <div className="flex items-center gap-3">
        <TimerIcon className="w-4 h-4 text-[#8e8e93]" />
        <span className="font-semibold tabular-nums text-base">
          {isSetInProgress ? 'Set' : 'Rest'}: {minutes}:{String(seconds).padStart(2, '0')}
        </span>
        {isSetInProgress ? (
          <button type="button" className="ml-auto min-h-11 text-sm text-[#aeaeb2]" onClick={onCancel}>Cancel timing</button>
        ) : onStart && (
          <button type="button" className="ml-auto min-h-11 px-3 rounded-lg bg-[#2c2c2e] text-sm font-semibold text-[var(--color-accent)]" onClick={onStart}>Start next set</button>
        )}
      </div>
    </div>
  )
}
