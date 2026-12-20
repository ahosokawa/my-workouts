# Measured rest and set timing

## Workout workflow

- Mark each set complete as usual after entering reps and RIR. The app automatically records the elapsed time since the previous logged completion. No new tap is required.
- Optionally tap **Start next set** in the sticky rest timer immediately before lifting. The rest clock stops, and the next set's regular completion checkmark records both measured rest and elapsed set/result-entry time. The start follows whichever exercise or set you actually complete next, not the planned order.
- **Cancel timing** returns to the normal rest clock and discards only the optional start; automatic completion-to-completion timing still works. Unchecking a completed set discards its timing and dependent intervals; redoing the set records a new event.
- The first set's completion establishes the baseline. Without an explicit start, actual rest and set duration are left blank, but the automatic interval is recorded for each subsequent set with a valid preceding completion. There is no separate End set button.

The active workout persists timings, sequence numbers and timer state in localStorage. Elapsed seconds come from wall-clock differences, not timer ticks, and include pauses, setup, and time spent away from the app. No automatic filtering of unusually long rests is performed. The timestamps are user-tap measurements, not sensor measurements: delayed taps and clock changes can affect them. Negative intervals are not exported.

## Synchronized exports

The existing sync manager writes all three files after a workout is saved. In-progress sessions remain device-local, consistent with existing backup behavior. The sync manager also catches up on startup if a saved session is newer than the last successful sync (even if the app closed before debounce).

| CSV column | JSON SetLog field | Meaning |
| --- | --- | --- |
| session_id | sessionId | Session identity |
| set_sequence | setSequence | Order of measured finishes within the session, independent of planned order |
| set_started_at | setStartedAt | ISO UTC optional Start next set tap |
| set_completed_at | setCompletedAt | ISO UTC completion checkmark |
| set_to_set_interval_sec | setToSetIntervalSec | Whole seconds between consecutive logged completions, including rest, the next set, and result entry; an approximate rest proxy, not actual rest |
| actual_rest_before_sec | actualRestBeforeSec | Whole seconds from prior measured completion to explicit start |
| actual_set_duration_sec | actualSetDurationSec | Whole seconds from optional start to completion checkmark, including result entry |
| rest_before_type | restBeforeType | same_exercise or exercise_transition |
| rest_before_set_sequence | restBeforeSetSequence | Predecessor sequence within the same session |
| rest_before_was_warmup | restBeforeWasWarmup | Whether the predecessor was a warmup |
| prescribed_rest_sec | prescribedRestSec | Explicit fixed working-set rest guidance |
| prescribed_rest_min_sec / prescribed_rest_max_sec | prescribedRestMinSec / prescribedRestMaxSec | Explicit range in exercise notes, where available |
| rest_timer_target_sec | restTimerTargetSec | Separate, enabled notification threshold captured at preceding completion |

The current set's set_type distinguishes warmup, working, supplemental, top set and AMRAP. Prescription guidance belongs to the working exercise and should not be treated as an exercise-transition or warmup target. It is never inferred from the rest notification settings.

The Markdown analysis includes timing definitions and weekly measurement coverage and separate mean summaries for automatic set-to-set intervals and actual rest. Use the CSV for set-level analysis against weight, reps and RIR. For working-set fatigue analysis, compare automatic intervals across comparable sets, or use measured actual rest when available. Do not pool the two measures in a single average or subtract a guessed set duration. Filter to same_exercise intervals where both rows are working sets and the predecessor isn't a warmup. Sort by session_id and set_sequence to inspect actual execution order.

Legacy completedAt remains the existing history/progression timestamp for compatibility; use setCompletedAt for measured completion. Historical records, skipped sets, and unmeasured intervals have missing timing fields (empty CSV cells). No data is backfilled from legacy session-save timestamps; the automatic completion interval is absent on records that predate it. A v1 or v2 backup can still be imported; v2 serialization retains optional timing fields without introducing a format/version change. Editing the result of a historical completed set preserves measured timing, but unmarking it invalidates its timing and any directly dependent rest interval.
