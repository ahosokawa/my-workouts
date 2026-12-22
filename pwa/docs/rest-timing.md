# Workout and set timing

## Workout workflow

- Start the workout, then mark each set complete as usual. Each checkmark records a timestamp and resets the rest clock while sets remain.
- The first completion sets the baseline. Each subsequent interval includes rest, setup, lifting, and result entry. Use it to compare pacing across similar sets. Exact rest and lifting time cannot be separated from checkmarks alone.
- Unchecking a set discards its timing and dependent intervals. Checking it again records a new completion.
- Finishing the workout saves total elapsed time as `durationSeconds` in the backup and rounded `duration_min` in the Sessions table.

The app saves active workout timing on the device. Elapsed time includes interruptions and time away from the app. Delayed taps and clock changes can affect intervals. The app omits negative intervals and keeps long ones. When resuming a workout from an older version, the app preserves completed measurements and discards any unfinished manual start.

## Synchronized exports

The existing sync manager writes all three files after a workout is saved. In-progress sessions remain device-local, consistent with existing backup behavior. The sync manager also catches up on startup if a saved session is newer than the last successful sync (even if the app closed before debounce).

| CSV column | JSON SetLog field | Meaning |
| --- | --- | --- |
| session_id | sessionId | Session identity |
| set_sequence | setSequence | Order of measured finishes within the session, independent of planned order |
| set_started_at | setStartedAt | Historical manual start in UTC |
| set_completed_at | setCompletedAt | ISO UTC completion checkmark |
| set_to_set_interval_sec | setToSetIntervalSec | Whole seconds between consecutive logged completions, including rest, setup, the next set, and result entry |
| actual_rest_before_sec | actualRestBeforeSec | Historical seconds from previous completion to manual start |
| actual_set_duration_sec | actualSetDurationSec | Historical seconds from manual start to checkmark, including result entry |
| rest_before_type | restBeforeType | same_exercise or exercise_transition |
| rest_before_set_sequence | restBeforeSetSequence | Predecessor sequence within the same session |
| rest_before_was_warmup | restBeforeWasWarmup | Whether the predecessor was a warmup |
| prescribed_rest_sec | prescribedRestSec | Explicit fixed working-set rest guidance |
| prescribed_rest_min_sec / prescribed_rest_max_sec | prescribedRestMinSec / prescribedRestMaxSec | Explicit range in exercise notes, where available |
| rest_timer_target_sec | restTimerTargetSec | Separate, enabled notification threshold captured at preceding completion |

The current set's set_type distinguishes warmup, working, supplemental, top set and AMRAP. Prescription guidance belongs to the working exercise and should not be treated as an exercise-transition or warmup target. It is never inferred from the rest notification settings.

The Markdown analysis includes timing definitions and weekly measurement coverage and separate mean summaries for automatic set-to-set intervals and actual rest. Use the CSV for set-level analysis against weight, reps and RIR. For working-set fatigue analysis, compare automatic intervals across comparable sets, or use measured actual rest when available. Do not pool the two measures in a single average or subtract a guessed set duration. Filter to same_exercise intervals where both rows are working sets and the predecessor isn't a warmup. Sort by session_id and set_sequence to inspect actual execution order.

Legacy completedAt remains the existing history/progression timestamp for compatibility; use setCompletedAt for measured completion. Historical records, skipped sets, and unmeasured intervals have missing timing fields (empty CSV cells). No data is backfilled from legacy session-save timestamps; the automatic completion interval is absent on records that predate it. A v1 or v2 backup can still be imported; v2 serialization retains optional timing fields without introducing a format/version change. Editing the result of a historical completed set preserves measured timing, but unmarking it invalidates its timing and any directly dependent rest interval.
