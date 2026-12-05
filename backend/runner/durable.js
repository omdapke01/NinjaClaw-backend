import { randomUUID } from "node:crypto";
import { Queue, Worker } from "bullmq";
import Redis from "ioredis";
import { RunError } from "./scheduler.js";
import { runActive, sandboxRuntime } from "./snapshot.js";

const name = "sandbox";
const admissionLifetime = 180_000;
const retention = 120_000;
const queuedLimit = 15_000;
const outputLimit = 64 * 1024;
const encodeScope = (scope) => JSON.stringify([scope.actorId, scope.workspaceId, scope.projectId]);
const keysFor = (namespace, id, workspaceId) => [
  `${namespace}:run:${id}`, `${namespace}:admitted`, `${namespace}:workspace:${workspaceId}`, `${namespace}:stdin:${id}`
];

const reserve = `
  redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[1])
  redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', ARGV[1])
  if redis.call('ZCARD', KEYS[2]) >= 18 then return 1 end
  if redis.call('ZCARD', KEYS[3]) >= 2 then return 2 end
  redis.call('ZADD', KEYS[2], ARGV[2], ARGV[3])
  redis.call('ZADD', KEYS[3], ARGV[2], ARGV[3])
  redis.call('PEXPIRE', KEYS[3], ARGV[4])
  redis.call('HSET', KEYS[1], 'scope', ARGV[5], 'snapshotId', ARGV[6], 'runtime', ARGV[7],
      'status', 'queued', 'submittedAt', ARGV[1], 'output', '', 'code', '', 'inputBytes', '0')
  redis.call('PEXPIRE', KEYS[1], ARGV[4])
  return 0
`;

const finish = `
  if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
  if ARGV[1] ~= '' and redis.call('HGET', KEYS[1], 'attempt') ~= ARGV[1] then return 0 end
  if redis.call('HGET', KEYS[1], 'ended') == '1' then return 0 end
  redis.call('HSET', KEYS[1], 'status', redis.call('HGET', KEYS[1], 'cancel') or ARGV[2], 'code', ARGV[3], 'ended', '1')
  if ARGV[4] ~= '' then redis.call('HSET', KEYS[1], 'output', ARGV[4]) end
  redis.call('ZREM', KEYS[2], ARGV[5])
  redis.call('ZREM', KEYS[3], ARGV[5])
  redis.call('DEL', KEYS[4])
  redis.call('PEXPIRE', KEYS[1], ARGV[6])
  return 1
`;

const claim = `
  if redis.call('EXISTS', KEYS[1]) == 0 or redis.call('HGET', KEYS[1], 'ended') == '1' or
      redis.call('HEXISTS', KEYS[1], 'cancel') == 1 then return 0 end
  redis.call('HSET', KEYS[1], 'attempt', ARGV[1], 'status', 'starting')
  return 1
`;

const progress = `
  if redis.call('HGET', KEYS[1], 'attempt') ~= ARGV[1] or redis.call('HGET', KEYS[1], 'ended') == '1' then return 0 end
  redis.call('HSET', KEYS[1], 'output', ARGV[2])
  if redis.call('HEXISTS', KEYS[1], 'cancel') == 0 then redis.call('HSET', KEYS[1], 'status', ARGV[3]) end
  return 1
`;

const cancel = `
  if redis.call('EXISTS', KEYS[1]) == 0 or redis.call('HGET', KEYS[1], 'ended') == '1' then return 0 end
  if redis.call('HGET', KEYS[1], 'status') == 'queued' then
    redis.call('HSET', KEYS[1], 'status', ARGV[1], 'ended', '1', 'cancel', ARGV[1])
    redis.call('PEXPIRE', KEYS[1], ARGV[2])
    redis.call('ZREM', KEYS[2], ARGV[3])
    redis.call('ZREM', KEYS[3], ARGV[3])
    redis.call('DEL', KEYS[4])
    return 2
  end
  redis.call('HSET', KEYS[1], 'status', 'stopping', 'cancel', ARGV[1])
  return 1
`;

const enqueueInput = `
  if redis.call('HGET', KEYS[1], 'status') ~= 'running' then return 0 end
  if tonumber(redis.call('HGET', KEYS[1], 'inputBytes')) + tonumber(ARGV[1]) > 65536 then return 2 end
  redis.call('HINCRBY', KEYS[1], 'inputBytes', ARGV[1])
  redis.call('RPUSH', KEYS[2], ARGV[2])
  redis.call('PEXPIRE', KEYS[2], ARGV[3])
  return 1
`;

export class DurableRuns {
  constructor({ redisUrl, store, execute, workerEnabled = true, workerOptions = {}, keyPrefix = "ninjaclaw-runs" }) {
    this.namespace = `{${keyPrefix}}`;
    this.store = store;
    this.execute = execute;
    this.redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 5000 });
    this.redis.on("error", () => console.error("Runner Redis connection failed."));
    this.queue = new Queue(name, { connection: this.redis, prefix: this.namespace });
    this.queue.on("error", () => console.error("Durable runner queue operation failed."));
    this.workerOptions = workerOptions;
    this.workerEnabled = workerEnabled;
  }

  async start() {
    await this.queue.waitUntilReady();
    await this.queue.setGlobalConcurrency(2);
    if (this.workerEnabled) {
      this.workerConnection = this.redis.duplicate({ maxRetriesPerRequest: null });
      this.workerConnection.on("error", () => console.error("Runner worker Redis connection failed."));
      this.worker = new Worker(name, (job) => this.process(job), {
        connection: this.workerConnection, prefix: this.namespace, concurrency: 2, lockDuration: 30000,
        stalledInterval: 15000, maxStalledCount: 1, ...this.workerOptions
      });
      this.worker.on("error", () => console.error("Durable runner worker operation failed."));
      await this.worker.waitUntilReady();
    }
  }

  async submit(scope, snapshot) {
    const id = `sandbox-${randomUUID()}`;
    const keys = keysFor(this.namespace, id, scope.workspaceId);
    const now = Date.now();
    const admitted = await this.redis.eval(reserve, keys.length, ...keys, now, now + admissionLifetime,
      id, admissionLifetime, encodeScope(scope), snapshot.snapshotId, sandboxRuntime(snapshot.entry));
    if (admitted === 1) throw new RunError(429, "The sandbox runner is at capacity. Try again shortly.");
    if (admitted === 2) throw new RunError(429, "Your workspace has reached its active run limit.");
    try {
      const reference = await this.store.put(id, snapshot);
      await this.queue.add("run", { scope, reference, submittedAt: now }, {
        jobId: id, attempts: 2, backoff: { type: "fixed", delay: 400 },
        removeOnComplete: { age: 180, count: 256 }, removeOnFail: { age: 180, count: 256 }
      });
    } catch {
      await this.end(id, scope, "", "error", null, "").catch(() => {});
      throw new RunError(503, "The runner could not persist the snapshot or queue the run.");
    }
    await this.redis.hincrby(`${this.namespace}:metrics`, "accepted", 1);
    return this.read(id, scope);
  }

  async state(id, scope) {
    const [key] = keysFor(this.namespace, id, scope.workspaceId);
    const state = await this.redis.hgetall(key);
    if (state.scope !== encodeScope(scope)) throw new RunError(404, "Run session not found.");
    return state;
  }

  async read(id, scope, cursor = 0) {
    let state = await this.state(id, scope);
    if (state.status === "queued" && Date.now() - Number(state.submittedAt) > queuedLimit) {
      await this.cancel(id, scope, "timed_out");
      state = await this.state(id, scope);
    } else if (runActive(state.status) && await (await this.queue.getJob(id))?.getState() === "failed") {
      await this.end(id, scope, "", "error", null, state.output + "\nThe runner did not recover this job.\n");
      state = await this.state(id, scope);
    }
    const output = state.output ?? "";
    const code = state.code ? Number(state.code) : null;
    const position = Number.isInteger(cursor) ? Math.max(0, Math.min(cursor, output.length)) : 0;
    return {
      sessionId: id, status: state.status, snapshotId: state.snapshotId, runtime: state.runtime, code,
      ok: runActive(state.status) || (state.status === "exited" && code === 0),
      output: output.slice(position), cursor: output.length
    };
  }

  async input(id, scope, line, cursor) {
    await this.state(id, scope);
    if (typeof line !== "string" || /[\r\n]/.test(line) || Buffer.byteLength(line) > 4096) {
      throw new RunError(400, "Send one line of terminal input at a time.");
    }
    const [key, , , input] = keysFor(this.namespace, id, scope.workspaceId);
    const result = await this.redis.eval(enqueueInput, 2, key, input, Buffer.byteLength(line) + 1, line, admissionLifetime);
    if (!result) throw new RunError(409, "This run is not accepting input.");
    if (result === 2) throw new RunError(429, "This run reached its terminal input limit.");
    return this.read(id, scope, cursor);
  }

  async cancel(id, scope, reason) {
    const keys = keysFor(this.namespace, id, scope.workspaceId);
    const status = await this.redis.eval(cancel, keys.length, ...keys, reason, retention, id);
    if (status === 2) {
      await this.queue.remove(id).catch(() => {});
      await this.redis.hincrby(`${this.namespace}:metrics`, reason, 1);
    }
  }

  async stop(id, scope, cursor) {
    await this.state(id, scope);
    await this.cancel(id, scope, "stopped");
    return this.read(id, scope, cursor);
  }

  async end(id, scope, attempt, status, code, output) {
    const keys = keysFor(this.namespace, id, scope.workspaceId);
    const changed = await this.redis.eval(finish, keys.length, ...keys, attempt, status, code ?? "", output, id, retention);
    if (changed) {
      const actual = await this.redis.hget(keys[0], "status");
      const metric = actual === "exited" && code !== 0 ? "failed" : actual;
      await this.redis.hincrby(`${this.namespace}:metrics`, metric, 1);
    }
  }

  async process(job) {
    const { scope, reference, submittedAt } = job.data;
    const id = job.id;
    const [key, , , input] = keysFor(this.namespace, id, scope.workspaceId);
    const attempt = randomUUID();
    if (Date.now() - submittedAt > queuedLimit && job.attemptsStarted === 1) {
      await this.end(id, scope, "", "timed_out", null, "Run queue wait exceeded its time limit.\n");
      return;
    }
    if (!await this.redis.eval(claim, 1, key, attempt)) return;
    const started = Date.now();
    let output = await this.redis.hget(key, "output") ?? "";
    let bytes = Buffer.byteLength(output);
    let phase = "starting";
    let sendInput;
    let polling = false;
    let terminal;
    const controller = new AbortController();
    const stop = (status, message) => {
      if (controller.signal.aborted) return;
      terminal = status;
      if (message) output += `\n${message}\n`;
      controller.abort();
    };
    const timeout = setTimeout(() => stop("timed_out", "Execution reached its time limit."), 26000);
    const poll = setInterval(async () => {
      if (polling || controller.signal.aborted) return;
      polling = true;
      try {
        const state = await this.redis.hgetall(key);
        if (state.attempt !== attempt || state.ended) return stop("error");
        if (state.cancel) return stop(state.cancel, "Execution stopped.");
        if (!await this.redis.eval(progress, 1, key, attempt, output, phase)) return stop("error");
        if (sendInput) {
          for (const line of await this.redis.lpop(input, 8) ?? []) sendInput(line);
        }
      } catch {
        stop("error", "The runner lost its connection to the job store.");
      } finally {
        polling = false;
      }
    }, 180);
    try {
      if (job.attemptsStarted === 1) await this.redis.hincrby(`${this.namespace}:metrics`, "queueMs", started - submittedAt);
      const snapshot = await this.store.get(reference);
      const code = controller.signal.aborted ? null : await this.execute({
        runId: `sandbox-${randomUUID()}`, snapshot, signal: controller.signal,
        onOutput: (chunk) => {
          if (bytes + Buffer.byteLength(chunk) > outputLimit) return stop("error", "Execution reached its output limit.");
          output += chunk;
          bytes += Buffer.byteLength(chunk);
        },
        onReady: (send) => {
          if (controller.signal.aborted) return;
          phase = "running";
          sendInput = send;
          void this.redis.hincrby(`${this.namespace}:metrics`, "startupMs", Date.now() - started).catch(() => {});
          void this.redis.hincrby(`${this.namespace}:metrics`, "started", 1).catch(() => {});
        }
      });
      await this.end(id, scope, attempt, terminal ?? (code === 124 ? "timed_out" : code === null ? "error" : "exited"), code, output);
    } catch {
      if (!terminal && job.attemptsMade + 1 < Number(job.opts.attempts)) {
        await this.redis.eval(progress, 1, key, attempt, output, "queued");
        throw new Error("Runner attempt failed before completion.");
      }
      await this.end(id, scope, attempt, terminal ?? "error", null, output + "\nThe runner could not complete the saved snapshot.\n");
    } finally {
      clearInterval(poll);
      clearTimeout(timeout);
    }
  }

  async statistics() {
    const [metrics, counts] = await Promise.all([
      this.redis.hgetall(`${this.namespace}:metrics`), this.queue.getJobCounts("waiting", "active", "delayed")
    ]);
    return {
      ...Object.fromEntries(Object.entries(metrics).map(([metric, value]) => [metric, Number(value)])),
      running: counts.active, queued: counts.waiting + counts.delayed
    };
  }

  async shutdown() {
    await this.worker?.close();
    await this.workerConnection?.quit();
    await this.queue.close();
    await this.redis.quit();
    this.store.close?.();
  }
}
