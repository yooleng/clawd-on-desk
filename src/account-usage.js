"use strict";

const { normalizeQuotaBucket } = require("../hooks/quota-bucket");

const EPOCH_SECONDS_MIN = 1_000_000_000;
const EPOCH_MILLISECONDS_MIN = 1_000_000_000_000;

function normalizeResetAt(value) {
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  if (raw >= EPOCH_MILLISECONDS_MIN) return Math.round(raw);
  if (raw >= EPOCH_SECONDS_MIN) return Math.round(raw * 1000);
  return null;
}

function windowLabel(durationMins) {
  const minutes = Number(durationMins);
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  const rounded = Math.round(minutes);
  if (rounded % (24 * 60) === 0) return `${rounded / (24 * 60)}D`;
  if (rounded % 60 === 0) return `${rounded / 60}h`;
  return `${rounded}m`;
}

function normalizeAccountUsageWindow(value) {
  const bucket = normalizeQuotaBucket(value);
  if (!bucket) return null;
  const out = { label: windowLabel(value && value.windowDurationMins), usedPercent: bucket.usedPercent };
  const resetAt = normalizeResetAt(value && (value.resetsAt ?? value.resetAt));
  if (resetAt) out.resetAt = resetAt;
  return out;
}

function normalizeCodexRateLimitsSnapshot(payload) {
  const rateLimits = payload && typeof payload.rateLimits === "object" ? payload.rateLimits : payload;
  if (!rateLimits || typeof rateLimits !== "object") return null;
  const primary = normalizeAccountUsageWindow(rateLimits.primary);
  const secondary = normalizeAccountUsageWindow(rateLimits.secondary);
  if (!primary && !secondary) return null;
  const out = {};
  if (primary) out.primary = primary;
  if (secondary) out.secondary = secondary;
  return out;
}

function normalizeClaudeAccountUsage(quota) {
  if (!quota || typeof quota !== "object") return null;
  const primary = normalizeAccountUsageWindow({
    ...quota.claudeFiveHour,
    windowDurationMins: 300,
  });
  const secondary = normalizeAccountUsageWindow({
    ...quota.claudeWeekly,
    windowDurationMins: 7 * 24 * 60,
  });
  if (!primary && !secondary) return null;
  const out = {};
  if (primary) out.primary = primary;
  if (secondary) out.secondary = secondary;
  return out;
}

function selectFreshestQuotaForDisplay(sessions, agentId, field) {
  let best = null;
  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || session.agentId !== agentId) continue;
    const quota = session[field];
    if (!quota || typeof quota !== "object") continue;
    const freshness = Number(session.metadataUpdatedAt) || Number(session.updatedAt) || 0;
    if (!best || freshness > best.freshness) best = { quota, freshness };
  }
  return best ? best.quota : null;
}

module.exports = {
  normalizeResetAt,
  windowLabel,
  normalizeAccountUsageWindow,
  normalizeCodexRateLimitsSnapshot,
  normalizeClaudeAccountUsage,
  selectFreshestQuotaForDisplay,
};
