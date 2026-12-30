"use strict";
(function attach(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MinebrainMind = api;
})(typeof globalThis === "object" ? globalThis : this, function createMindModel() {
  const WINDOW_MS = 5 * 60 * 1000;
  function clamp(value) { return Math.max(0, Math.min(100, Math.round(value))); }
  function normalize(entry) {
    if (!entry) return null;
    const telemetry = entry.kind === "telemetry" ? (entry.data || {}) : entry;
    const type = String(telemetry.eventType || telemetry.event_type || "");
    const data = telemetry.data && typeof telemetry.data === "object" ? telemetry.data : {};
    const timestamp = telemetry.timestamp || entry.timestamp || data.timestamp || null;
    const parsed = timestamp ? Date.parse(timestamp) : NaN;
    return { type, recordType: String(telemetry.recordType || telemetry.type || ""), data, timestamp, timeMs: Number.isFinite(parsed) ? parsed : null };
  }
  function historyItem(record) {
    const d = record.data || {};
    const entity = d.entity || d;
    const name = entity.entity_name || entity.name || entity.type || "entity";
    const distance = Number(entity.distance);
    const nearText = Number.isFinite(distance) ? " · " + distance.toFixed(1) + " blocks away" : "";
    switch (record.type) {
      case "entity_entered_range":
        return { title: entity.hostile ? "Hostile detected nearby" : "New entity detected", detail: name + nearText, emotion: entity.hostile ? "Caution" : "Curiosity", timestamp: record.timestamp };
      case "entity_left_range":
        return { title: "Entity left detection range", detail: "A previously observed entity is no longer nearby.", emotion: "Caution easing", timestamp: record.timestamp };
      case "health_decreased":
        return { title: "Health decreased", detail: "Current health: " + (d.current ?? d.health ?? "unknown"), emotion: "Caution", timestamp: record.timestamp };
      case "health_increased":
        return { title: "Health recovered", detail: "Current health: " + (d.current ?? d.health ?? "unknown"), emotion: "Satisfaction", timestamp: record.timestamp };
      case "death":
        return { title: "Death event recorded", detail: "A high-impact negative event entered the activity history.", emotion: "Caution / frustration", timestamp: record.timestamp };
      case "safety_override":
        return { title: "Safety override activated", detail: String(d.reason || "Threat response") + (d.hostile_name ? " · " + d.hostile_name : ""), emotion: "Caution", timestamp: record.timestamp };
      case "block_place_started":
        return { title: "Block placement started", detail: String(d.item_name || "Block") + (d.intent ? " · " + d.intent : ""), emotion: "Curiosity", timestamp: record.timestamp };
      case "block_place_verified":
        return { title: "Block placement verified", detail: String(d.item_name || "Block") + " placement was confirmed.", emotion: "Curiosity / satisfaction", timestamp: record.timestamp };
      case "block_place_unverified":
      case "block_place_failed":
        return { title: "Block placement not confirmed", detail: String(d.reason || d.message || "The placement did not verify."), emotion: "Frustration", timestamp: record.timestamp };
      case "block_break_verified":
        return { title: "Block break verified", detail: String(d.block_name || "Block") + " was confirmed broken.", emotion: "Satisfaction", timestamp: record.timestamp };
      case "block_break_failed":
      case "block_break_unverified":
      case "block_break_interrupted":
      case "action_rejected":
      case "interaction_failed":
      case "interaction_action_rejected":
      case "block_autonomy_cycle_failed":
        return { title: "Action did not complete", detail: String(d.reason || d.message || d.action_name || "A recorded action failed or was interrupted."), emotion: "Frustration", timestamp: record.timestamp };
      case "interaction_completed":
        return { title: "Interaction completed", detail: String(d.action_name || "Interaction") + " completed successfully.", emotion: "Satisfaction", timestamp: record.timestamp };
      case "block_autonomy_action_finished":
        return { title: d.success ? "Autonomous block action succeeded" : "Autonomous block action ended", detail: String(d.action || d.block_name || d.reason || "Block autonomy cycle"), emotion: d.success ? "Satisfaction" : "Curiosity", timestamp: record.timestamp };
      case "policy_movement_stalled":
        return { title: "Movement progress stalled", detail: "Repeated " + String(d.action_name || d.movement_group || "movement") + " actions produced no horizontal progress across " + Number(d.consecutive_no_progress_samples || 0) + " observations.", emotion: "Frustration / reconsideration", timestamp: record.timestamp };
      case "policy_movement_recovered":
        return { title: "Movement progress resumed", detail: "MINEBRAIN moved " + Number(d.distance_moved || 0).toFixed(2) + " blocks horizontally after a stall.", emotion: "Progress / satisfaction", timestamp: record.timestamp };
      case "action_applied":
        return { title: "Policy action applied", detail: String(d.action_name || "Action") + (d.safety_overridden ? " · safety override" : ""), emotion: "Activity", timestamp: record.timestamp };
      case "run_started":
        return { title: "MINEBRAIN run started", detail: "A new agent run entered telemetry.", emotion: "Activity", timestamp: record.timestamp };
      case "respawn":
        return { title: "MINEBRAIN respawned", detail: "A new life cycle began.", emotion: "Caution easing", timestamp: record.timestamp };
      default: return null;
    }
  }
  function derive(activity, nowValue) {
    const now = Number.isFinite(nowValue) ? nowValue : Date.now();
    const all = (Array.isArray(activity) ? activity : []).map(normalize).filter(item => item && (item.type || item.recordType));
    const recent = all.filter(item => item.timeMs === null || (now - item.timeMs <= WINDOW_MS && now - item.timeMs >= -60000));
    const observations = recent.filter(item => item.recordType === "snapshot" || item.type === "observation");
    const events = recent.filter(item => item.recordType !== "snapshot" && item.type && item.type !== "observation");
    const latestObservation = observations.slice(-1)[0] || null;
    const latest = latestObservation ? latestObservation.data : {};
    const nav = latest.navigation || {};
    const nearby = Array.isArray(latest.nearby_entities) ? latest.nearby_entities : [];
    const hostileEntities = nearby.filter(entity => entity && entity.hostile);
    const nearestHostile = nav.nearest_hostile || hostileEntities.slice().sort((a, b) => Number(a.distance) - Number(b.distance))[0] || null;
    const healthValue = Number(latest.health ?? latest.player?.health);
    const hungerValue = Number(latest.hunger ?? latest.player?.hunger);
    const health = Number.isFinite(healthValue) ? healthValue : null;
    const hunger = Number.isFinite(hungerValue) ? hungerValue : null;
    const actionNames = new Set(), positions = new Set();
    for (const item of recent) {
      const d = item.data || {}, action = d.action || {};
      const actionName = action.name || d.action_name || d.policy_action_name;
      if (actionName) actionNames.add(String(actionName));
      if (item.recordType === "snapshot" || item.type === "observation") {
        const p = d.position || d.player?.position || {};
        if ([p.x, p.y, p.z].every(value => Number.isFinite(Number(value)))) positions.add([Math.floor(Number(p.x) / 4), Math.floor(Number(p.y) / 4), Math.floor(Number(p.z) / 4)].join(":"));
      }
    }
    const count = type => events.filter(item => item.type === type).length;
    const successes = count("block_place_verified") + count("block_break_verified") + count("interaction_completed")
      + events.filter(item => item.type === "block_autonomy_action_finished" && item.data.success === true).length;
    const failures = count("action_rejected") + count("interaction_failed") + count("interaction_action_rejected")
      + count("block_place_failed") + count("block_place_unverified") + count("block_break_failed")
      + count("block_break_unverified") + count("block_break_interrupted") + count("block_autonomy_cycle_failed")
      + count("navigation_start_failed");
    const movementStalls = count("policy_movement_stalled");
    const movementRecoveries = count("policy_movement_recovered");
    const movementActions = new Set(["forward", "forward_jump", "backward", "strafe_left", "strafe_right"]);
    const latestMovementAction = events.slice().reverse().find(item => item.type === "action_applied" && movementActions.has(String(item.data.action_name || item.data.policy_action_name || ""))) || null;
    const latestStall = events.slice().reverse().find(item => item.type === "policy_movement_stalled") || null;
    const latestRecovery = events.slice().reverse().find(item => item.type === "policy_movement_recovered") || null;
    const latestMovementSignal = events.slice().reverse().find(item => item.type === "policy_movement_stalled" || item.type === "policy_movement_recovered") || null;
    const movementActionIndex = latestMovementAction ? events.indexOf(latestMovementAction) : -1;
    const movementSignalIndex = latestMovementSignal ? events.indexOf(latestMovementSignal) : -1;
    const actionGroup = latestMovementAction
      ? ({ forward: "forward", forward_jump: "forward", backward: "backward", strafe_left: "left", strafe_right: "right" })[String(latestMovementAction.data.action_name || latestMovementAction.data.policy_action_name || "")]
      : null;
    const stalledGroup = latestStall
      ? String(latestStall.data.movement_group || ({ forward: "forward", forward_jump: "forward", backward: "backward", strafe_left: "left", strafe_right: "right" })[String(latestStall.data.action_name || "")] || "")
      : "";
    let movementStatus = "waiting";
    if (latestStall && events.indexOf(latestStall) > events.indexOf(latestRecovery)) {
      movementStatus = movementActionIndex > movementSignalIndex && actionGroup && stalledGroup && actionGroup !== stalledGroup
        ? "rechecking"
        : "stalled";
    } else if (latestRecovery) {
      movementStatus = movementActionIndex > movementSignalIndex ? "monitoring" : "recovered";
    } else if (latestMovementAction) {
      movementStatus = "monitoring";
    }
    const movement = {
      status: movementStatus,
      lastActionName: latestMovementAction ? String(latestMovementAction.data.action_name || latestMovementAction.data.policy_action_name || "Movement") : latestMovementSignal ? String(latestMovementSignal.data.action_name || latestMovementSignal.data.movement_group || "Movement") : null,
      stallCount: movementStalls,
      recoveryCount: movementRecoveries,
      lastNoProgressSamples: latestStall ? Number(latestStall.data.consecutive_no_progress_samples || 0) : 0,
      lastSignalTimestamp: latestMovementSignal ? latestMovementSignal.timestamp : null
    };
    const hostileEntries = events.filter(item => item.type === "entity_entered_range" && ((item.data.entity || item.data).hostile === true)).length;
    const deaths = count("death"), healthDrops = count("health_decreased"), safetyOverrides = count("safety_override");
    const novelEntities = count("entity_entered_range"), verifiedPlacements = count("block_place_verified");
    const movementRegions = positions.size;
    const nearbyDistance = nearestHostile ? Number(nearestHostile.distance) : NaN;
    const hostilePressure = nearestHostile ? 22 + (Number.isFinite(nearbyDistance) ? Math.max(0, 34 - nearbyDistance * 4) : 10) : Math.min(16, hostileEntities.length * 8);
    const healthPressure = health === null ? 0 : health <= 5 ? 28 : health <= 10 ? 17 : health <= 14 ? 8 : 0;
    const curiosity = clamp(12 + Math.min(32, actionNames.size * 8) + Math.min(24, novelEntities * 6)
      + Math.min(24, Math.max(0, movementRegions - 1) * 4) + Math.min(18, (count("block_place_started") + verifiedPlacements) * 9));
    const caution = clamp(4 + hostilePressure + healthPressure + Math.min(18, hostileEntries * 12)
      + Math.min(20, healthDrops * 8) + Math.min(45, deaths * 45) + Math.min(18, safetyOverrides * 12));
    const satisfaction = clamp(5 + Math.min(78, successes * 17) + Math.min(12, count("health_increased") * 4));
    const frustration = clamp(4 + Math.min(82, failures * 17) + Math.min(18, deaths * 9) + Math.min(24, movementStalls * 8));
    const excitement = clamp(7 + Math.min(45, novelEntities * 11) + Math.min(25, verifiedPlacements * 12) + Math.min(24, successes * 8));
    const available = recent.length > 0;
    const coverage = clamp(Math.min(100, events.length * 7 + observations.length * 2 + actionNames.size * 4 + movementStalls * 3 + movementRecoveries * 3));
    const emotions = [
      { id: "curiosity", label: "Curiosity", value: available ? curiosity : null, reason: actionNames.size || novelEntities || movementRegions > 1 || verifiedPlacements
        ? actionNames.size + " action types, " + novelEntities + " new entity detections, and " + Math.max(0, movementRegions - 1) + " new nearby position zones."
        : "No strong novelty signal in the recent telemetry window." },
      { id: "caution", label: "Caution", value: available ? caution : null, reason: nearestHostile
        ? "Nearest hostile: " + (nearestHostile.name || "unknown") + (Number.isFinite(nearbyDistance) ? " at " + nearbyDistance.toFixed(1) + " blocks." : ".")
        : healthPressure ? "Current health is " + health + " / 20." : deaths || healthDrops || safetyOverrides
          ? deaths + " deaths, " + healthDrops + " health drops, and " + safetyOverrides + " safety overrides recently."
          : "No direct danger signal is currently visible." },
      { id: "satisfaction", label: "Satisfaction", value: available ? satisfaction : null, reason: successes
        ? successes + " verified placements, breaks, or completed interactions in the recent window."
        : "No verified successful outcome has been recorded recently." },
      { id: "frustration", label: "Frustration", value: available ? frustration : null, reason: failures || movementStalls
        ? failures + " failed, rejected, interrupted, or unverified actions and " + movementStalls + " stalled movement sequences in the recent window."
        : "Few recent action-failure signals." },
      { id: "excitement", label: "Excitement", value: available ? excitement : null, reason: novelEntities || verifiedPlacements || successes
        ? novelEntities + " new entity detections, " + verifiedPlacements + " verified placements, and " + successes + " successful outcomes."
        : "No strong discovery or success signal in the recent telemetry window." }
    ];
    const dominant = available ? emotions.slice().sort((a, b) => b.value - a.value)[0] : null;
    const history = events.map(historyItem).filter(Boolean).slice(-12).reverse();
    const coverageLabel = coverage >= 70 ? "Good" : coverage >= 35 ? "Building" : "Early";
    return {
      available, dominant, emotions, history, coverage, coverageLabel,
      eventCount: events.length, observationCount: observations.length,
      health, hunger, movement, nearbyHostiles: Math.max(hostileEntities.length, Number(nav.hostile_count) || 0),
      nearestHostile: nearestHostile ? { name: nearestHostile.name || "Unknown", distance: Number.isFinite(nearbyDistance) ? nearbyDistance : null } : null,
      windowMinutes: 5
    };
  }
  return { derive };
});