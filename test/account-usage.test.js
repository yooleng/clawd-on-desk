"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

const {
  normalizeCodexRateLimitsSnapshot,
  selectFreshestQuotaForDisplay,
} = require("../src/account-usage");

describe("account usage", () => {
  it("normalizes Codex primary/secondary windows with dynamic labels and epoch seconds", () => {
    assert.deepStrictEqual(normalizeCodexRateLimitsSnapshot({
      primary: { usedPercent: 23.2, resetsAt: 1784958120, windowDurationMins: 300 },
      secondary: { usedPercent: 41, resetsAt: 1785220000000, windowDurationMins: 10080 },
    }), {
      primary: { label: "5h", usedPercent: 23, resetAt: 1784958120000 },
      secondary: { label: "7D", usedPercent: 41, resetAt: 1785220000000 },
    });
  });

  it("keeps usable unexpected window lengths, clamps percentages, and rejects malformed snapshots", () => {
    assert.deepStrictEqual(normalizeCodexRateLimitsSnapshot({
      primary: { usedPercent: 121, windowDurationMins: 90 },
      secondary: { usedPercent: -3, windowDurationMins: 30 },
    }), {
      primary: { label: "90m", usedPercent: 100 },
      secondary: { label: "30m", usedPercent: 0 },
    });
    assert.strictEqual(normalizeCodexRateLimitsSnapshot({ primary: { usedPercent: "nope" } }), null);
  });

  it("selects account quota by metadata freshness before session lifecycle freshness", () => {
    const quota = selectFreshestQuotaForDisplay([
      { agentId: "claude-code", updatedAt: 900, metadataUpdatedAt: 100, claudeQuota: { claudeFiveHour: { usedPercent: 10 } } },
      { agentId: "claude-code", updatedAt: 200, metadataUpdatedAt: 300, claudeQuota: { claudeFiveHour: { usedPercent: 20 } } },
    ], "claude-code", "claudeQuota");
    assert.deepStrictEqual(quota, { claudeFiveHour: { usedPercent: 20 } });
  });
});
