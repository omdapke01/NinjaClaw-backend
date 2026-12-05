import { randomUUID } from "node:crypto";
import { runActive, sameScope, sandboxRuntime } from "./snapshot.js";

export class RunError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class RunScheduler {
  constructor(execute, { slots = 2, maxPending = 18, workspaceLimit = 2, timeoutMs = 26000, queueMs = 15000, retentionMs = 120000 } = {}) {
    Object.assign(this, { execute, slots, maxPending, workspaceLimit, timeoutMs, queueMs, retentionMs });
    this.jobs = new Map();
    this.waiting = [];
    this.active = 0;
    this.metrics = { accepted: 0, completed: 0, failed: 0, stopped: 0, timedOut: 0, queueMs: 0, startupMs: 0, started: 0, outputLimit: 0 };
  }

  add(scope, snapshot) {
    for (const job of this.jobs.values()) {
      if (job.completedAt && Date.now() - job.completedAt > this.retentionMs) this.jobs.delete(job.id);
    }
    if (this.jobs.size >= 256 || this.waiting.length + this.active >= this.maxPending) {
      throw new RunError(429, "The sandbox runner is at capacity. Try again shortly.");
    }
    const forWorkspace = Array.from(this.jobs.values()).filter((job) => job.scope.workspaceId === scope.workspaceId && runActive(job.status));
    if (forWorkspace.length >= this.workspaceLimit) throw new RunError(429, "Your workspace has reached its active run limit.");
    const job = {
      id: `sandbox-${randomUUID()}`, scope, snapshot, snapshotId: snapshot.snapshotId, runtime: sandboxRuntime(snapshot.entry),
      output: "", outputBytes: 0,
      inputBytes: 0, status: "queued", code: null, submittedAt: Date.now(), controller: new AbortController()
    };
    this.jobs.set(job.id, job);
    this.waiting.push(job);
    job.queueTimer = setTimeout(() => this.halt(job, "timed_out", "Run queue wait exceeded its time limit."), this.queueMs);
    this.metrics.accepted++;
    this.dispatch();
    return this.view(job);
  }

  dispatch() {
    while (this.active < this.slots && this.waiting.length) {
      const job = this.waiting.shift();
      this.active++;
      void this.run(job).finally(() => {
        this.active--;
        this.dispatch();
      });
    }
  }

  async run(job) {
    clearTimeout(job.queueTimer);
    job.status = "starting";
    const start = Date.now();
    this.metrics.queueMs += start - job.submittedAt;
    job.queueMs = start - job.submittedAt;
    const timer = setTimeout(() => this.halt(job, "timed_out", "Execution reached its time limit."), this.timeoutMs);
    try {
      const code = await this.execute({
        runId: job.id, snapshot: job.snapshot, signal: job.controller.signal,
        onOutput: (chunk) => this.append(job, chunk),
        onReady: (sendInput) => {
          if (job.controller.signal.aborted) return;
          job.status = "running";
          job.sendInput = sendInput;
          job.startupMs = Date.now() - start;
          this.metrics.startupMs += job.startupMs;
          this.metrics.started++;
        }
      });
      job.code = code;
      this.finish(job, job.terminalStatus ?? (code === 124 ? "timed_out" : code === null ? "error" : "exited"));
    } catch {
      if (!job.terminalStatus) this.append(job, "\nThe isolated runner could not start the saved program. Check the runner service and image.\n");
      this.finish(job, job.terminalStatus ?? "error");
    } finally {
      clearTimeout(timer);
    }
  }

  append(job, chunk) {
    if (!chunk) return;
    const size = Buffer.byteLength(chunk);
    if (job.outputBytes + size > 64 * 1024) {
      if (job.terminalStatus) return;
      this.metrics.outputLimit++;
      this.halt(job, "error", "Execution reached its output limit.");
      return;
    }
    job.outputBytes += size;
    job.output += chunk;
  }

  halt(job, status, message) {
    if (!runActive(job.status) || job.terminalStatus) return;
    job.terminalStatus = status;
    job.output += `\n${message}\n`;
    if (job.status === "queued") {
      this.waiting = this.waiting.filter((waiting) => waiting !== job);
      this.finish(job, status);
      return;
    }
    job.status = "stopping";
    job.controller.abort();
  }

  finish(job, status) {
    clearTimeout(job.queueTimer);
    job.status = status;
    job.completedAt = Date.now();
    job.snapshot = null;
    job.sendInput = null;
    const expire = setTimeout(() => this.jobs.delete(job.id), this.retentionMs);
    expire.unref();
    this.metrics.completed++;
    if (status === "stopped") this.metrics.stopped++;
    else if (status === "timed_out") this.metrics.timedOut++;
    else if (status === "error" || job.code !== 0) this.metrics.failed++;
  }

  find(id, scope) {
    const job = this.jobs.get(id);
    if (!job || !sameScope(job.scope, scope) || (job.completedAt && Date.now() - job.completedAt > this.retentionMs)) {
      throw new RunError(404, "Run session not found.");
    }
    return job;
  }

  input(job, line) {
    if (job.status !== "running" || !job.sendInput) throw new RunError(409, "This run is not accepting input.");
    if (typeof line !== "string" || /[\r\n]/.test(line) || Buffer.byteLength(line) > 4096) {
      throw new RunError(400, "Send one line of terminal input at a time.");
    }
    if (job.inputBytes + Buffer.byteLength(line) + 1 > 64 * 1024) throw new RunError(429, "This run reached its terminal input limit.");
    if (!job.sendInput(line)) throw new RunError(409, "This run is not accepting input.");
    job.inputBytes += Buffer.byteLength(line) + 1;
  }

  view(job, cursor = 0) {
    const position = Number.isInteger(cursor) ? Math.max(0, Math.min(cursor, job.output.length)) : 0;
    return {
      sessionId: job.id, snapshotId: job.snapshotId,
      cursor: job.output.length, output: job.output.slice(position),
      status: job.status, code: job.code, runtime: job.runtime,
      ok: runActive(job.status) || (job.status === "exited" && job.code === 0)
    };
  }

  shutdown() {
    for (const job of this.jobs.values()) this.halt(job, "stopped", "Runner service is shutting down.");
  }
}
