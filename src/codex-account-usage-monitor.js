"use strict";

const { spawn: defaultSpawn } = require("node:child_process");
const { normalizeCodexRateLimitsSnapshot } = require("./account-usage");

const RETRY_DELAYS_MS = [5_000, 15_000, 60_000];

class CodexAccountUsageMonitor {
  constructor(options = {}) {
    this.spawn = options.spawn || defaultSpawn;
    this.isCodexInstalled = options.isCodexInstalled || (() => false);
    this.isCodexEnabled = options.isCodexEnabled || (() => false);
    this.onUsageChange = options.onUsageChange || (() => {});
    this.logWarn = options.logWarn || (() => {});
    this.setTimeout = options.setTimeout || setTimeout;
    this.clearTimeout = options.clearTimeout || clearTimeout;
    this.child = null;
    this.usage = null;
    this.buffer = "";
    this.retryTimer = null;
    this.retryIndex = 0;
    this.started = false;
    this.nextRequestId = 1;
  }

  isEligible() {
    return this.isCodexInstalled() === true && this.isCodexEnabled() === true;
  }

  getUsage() {
    return this.usage;
  }

  start() {
    this.started = true;
    if (!this.isEligible()) return false;
    if (this.child) return true;
    this.spawnChild();
    return true;
  }

  refreshEligibility() {
    if (!this.isEligible()) {
      this.stopChild();
      this.clearUsage();
      return false;
    }
    if (this.started && !this.child) this.spawnChild();
    return true;
  }

  stop() {
    this.started = false;
    if (this.retryTimer) this.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.stopChild();
    this.clearUsage();
  }

  clearUsage() {
    if (!this.usage) return;
    this.usage = null;
    this.onUsageChange(null);
  }

  spawnChild() {
    if (!this.started || !this.isEligible() || this.child) return;
    let child;
    try {
      child = this.spawn("codex", ["app-server"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } catch (err) {
      this.handleFailure(err);
      return;
    }
    this.child = child;
    this.buffer = "";
    const onSpawn = () => this.sendInitialize(child);
    child.once("spawn", onSpawn);
    child.on("error", (err) => this.handleFailure(err, child));
    child.on("close", () => this.handleFailure(null, child));
    if (child.stdout) child.stdout.on("data", (chunk) => this.handleStdout(chunk));
    if (child.stderr) child.stderr.on("data", () => {});
  }

  stopChild() {
    const child = this.child;
    this.child = null;
    if (child && typeof child.kill === "function") {
      try { child.kill(); } catch {}
    }
  }

  send(child, method, params) {
    if (!child || child !== this.child || !child.stdin || typeof child.stdin.write !== "function") return null;
    const id = this.nextRequestId++;
    try {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params: params === undefined ? null : params })}\n`);
      return id;
    } catch (err) {
      this.handleFailure(err, child);
      return null;
    }
  }

  sendInitialize(child) {
    this.send(child, "initialize", {
      clientInfo: { name: "clawd-on-desk", version: "1" },
      capabilities: {},
    });
  }

  handleStdout(chunk) {
    this.buffer += String(chunk || "");
    let newline;
    while ((newline = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      this.handleMessage(message);
    }
  }

  handleMessage(message) {
    if (!message || typeof message !== "object") return;
    if (message.id === 1 && message.result !== undefined) {
      this.send(this.child, "account/rateLimits/read");
      return;
    }
    if (message.method === "account/rateLimits/updated") {
      this.publish(message.params);
      return;
    }
    if (message.result && (message.id === 2 || message.result.rateLimits || message.result.primary)) {
      this.publish(message.result);
    }
  }

  publish(payload) {
    const normalized = normalizeCodexRateLimitsSnapshot(payload);
    const next = normalized ? { ...(this.usage || {}), ...normalized } : null;
    if (JSON.stringify(next) === JSON.stringify(this.usage)) return;
    this.usage = next;
    this.retryIndex = 0;
    this.onUsageChange(next);
  }

  handleFailure(err, child) {
    if (child && child !== this.child) return;
    if (err) this.logWarn("Clawd: Codex account usage unavailable:", err && err.message ? err.message : err);
    this.stopChild();
    if (!this.started || !this.isEligible() || this.retryTimer) return;
    const delay = RETRY_DELAYS_MS[Math.min(this.retryIndex++, RETRY_DELAYS_MS.length - 1)];
    this.retryTimer = this.setTimeout(() => {
      this.retryTimer = null;
      this.spawnChild();
    }, delay);
    if (this.retryTimer && typeof this.retryTimer.unref === "function") this.retryTimer.unref();
  }
}

module.exports = CodexAccountUsageMonitor;
