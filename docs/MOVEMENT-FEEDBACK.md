# MINEBRAIN Movement Feedback

The body agent publishes telemetry for neural-policy movement progress. The Dashboard Mind page reads these events from the existing telemetry archive and displays them beside the emotion-like estimates.

## Detection rules

- Translation actions are grouped by direction. `forward` and `forward_jump` share the forward group.
- A progress sample is horizontal displacement in X/Z of at least 0.18 blocks. Vertical bobbing from repeated jumping does not count as travel.
- Three consecutive no-progress samples emit `policy_movement_stalled`.
- Repeated short policy actions in the same direction share a short-lived no-progress streak so the one-second action timer does not reset the detector.
- Horizontal progress after a stall emits `policy_movement_recovered`.
- A direction change resets the no-progress count but preserves a short recovery watch while MINEBRAIN considers another action. A long gap, death, respawn, disconnection, or shutdown clears the watch.

## Telemetry events

| Event | Meaning |
| --- | --- |
| `policy_movement_stalled` | The current movement direction failed to produce measurable horizontal progress across the configured sample threshold. |
| `policy_movement_recovered` | Horizontal movement resumed after a reported stall. |
| `policy_movement_action_ended` | A bounded movement action ended, including its direction group and whether a stall had already been observed. |

The Mind page shows stall detections and recoveries from its five-minute telemetry window. Its status labels describe the latest recorded evidence, not a claim about consciousness or subjective feeling.

## Important boundary

The dashboard panel is a diagnostic view and does not steer MINEBRAIN. Separately, the body agent sends a stall event to the Python brain with the action’s observation sequence. When that sequence matches the pending PPO transition, the reward system applies a one-time -0.20 movement-stall penalty. This teaches the policy that the selected action failed to make progress without telling it which direction to choose. The neural policy remains responsible for the next action. A dashboard status of "rechecking" means a different direction was selected after a stall; fresh position samples are still needed to confirm progress.
