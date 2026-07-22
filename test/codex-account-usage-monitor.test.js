"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { describe, it } = require("node:test");
const { PassThrough } = require("node:stream");
const CodexAccountUsageMonitor = require("../src/codex-account-usage-monitor");

function makeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.killed = false;
  child.kill = () => { child.killed = true; return true; };
  return child;
}

describe("CodexAccountUsageMonitor", () => {
  it("reads and subscribes to rate limits only while the Codex integration is eligible", () => {
    const child = makeChild();
    const spawned = [];
    const updates = [];
    const monitor = new CodexAccountUsageMonitor({
      spawn: (...args) => { spawned.push(args); return child; },
      isCodexInstalled: () => true,
      isCodexEnabled: () => true,
      onUsageChange: (usage) => updates.push(usage),
      setTimeout: () => null,
    });

    assert.equal(monitor.start(), true);
    assert.deepStrictEqual(spawned[0].slice(0, 2), ["codex", ["app-server"]]);
    const sent = [];
    child.stdin.on("data", (chunk) => sent.push(JSON.parse(String(chunk))));
    child.emit("spawn");
    assert.equal(sent[0].method, "initialize");

    child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} })}\n`);
    assert.equal(sent[1].method, "account/rateLimits/read");
    child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, result: { rateLimits: {
      primary: { usedPercent: 23, resetsAt: 1784958120, windowDurationMins: 300 },
      secondary: { usedPercent: 41, resetsAt: 1785220000000, windowDurationMins: 10080 },
    } } })}\n`);
    assert.deepStrictEqual(updates.at(-1), {
      primary: { label: "5h", usedPercent: 23, resetAt: 1784958120000 },
      secondary: { label: "7D", usedPercent: 41, resetAt: 1785220000000 },
    });

    child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", method: "account/rateLimits/updated", params: { rateLimits: {
      primary: { usedPercent: 30, windowDurationMins: 300 },
    } } })}\n`);
    assert.deepStrictEqual(updates.at(-1), {
      primary: { label: "5h", usedPercent: 30 },
      secondary: { label: "7D", usedPercent: 41, resetAt: 1785220000000 },
    });
    monitor.stop();
    assert.equal(child.killed, true);
  });

  it("is inert when Codex is disabled and clears data on ineligible refresh", () => {
    const updates = [];
    const monitor = new CodexAccountUsageMonitor({
      spawn: () => { throw new Error("must not spawn"); },
      isCodexInstalled: () => false,
      isCodexEnabled: () => true,
      onUsageChange: (usage) => updates.push(usage),
    });
    assert.equal(monitor.start(), false);
    assert.equal(monitor.getUsage(), null);
    monitor.refreshEligibility();
    assert.deepStrictEqual(updates, []);
  });
});
