# MINEBRAIN Movement Feedback

The body agent publishes telemetry for neural-policy movement progress. The Dashboard Mind page reads these events from the existing telemetry archive and displays them beside the emotion-like estimates.

## Detection rules

- Translation actions are grouped by direction. `forward` and `forward_jump` share the forward group.
- A progress sample is horizontal displacement in X/Z of at least 0.18 blocks. Vertical bobbing from repeated jumping does not count as travel.
- Three consecutive no-progress samples emit `policy_movement_stalled`.
- Repeated short policy actions in the same direction share a short-lived no-progress streak so the one-second action timer does not reset the detector.
- Horizontal progress after a stall emits `policy_movement_recovered`.
- A changed movement direction, a long gap, death, respawn, disconnection, or another lifecycle reset clears the previous streak.

## Telemetry events

| Event | Meaning |
| --- | --- |
| `policy_movement_stalled` | The current movement direction failed to produce measurable horizontal progress across the configured sample threshold. |
| `policy_movement_recovered` | Horizontal movement resumed after a reported stall. |
| `policy_movement_action_ended` | A bounded movement action ended, including its direction group and whether a stall had already been observed. |

The Mind page shows stall detections and recoveries from its five-minute telemetry window. Its status labels describe the latest recorded evidence, not a claim about consciousness or subjective feeling.

## Important boundary

This feature is diagnostic telemetry only. It does not rotate MINEBRAIN, choose a new direction, break blocks, or force a recovery action. The neural policy remains responsible for selecting the next action. A dashboard status of "rechecking" means a different direction was selected after a stall; fresh position samples are still needed to confirm progress.
