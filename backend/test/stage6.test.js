import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { dockerRunner } from "../runner/docker.js";
import { RunScheduler } from "../runner/scheduler.js";
import { isRunPath, runActive, runSnapshotId, validateSnapshot } from "../runner/snapshot.js";

const docker = promisify(execFile);
const scope = { workspaceId: "workspace-a", actorId: "editor-a", projectId: "project-a" };

function snapshot(files, entry = "main.js") {
  return { files, entry, snapshotId: runSnapshotId(files, entry) };
}

async function completed(scheduler, id) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const result = scheduler.view(scheduler.find(id, scope));
    if (!runActive(result.status)) return result;
    await delay(50);
  }
  assert.fail("The run did not finish in time.");
}

test("binds saved JavaScript snapshots to the exact bytes and filters private workspace paths", () => {
  const files = [{ path: "main.js", content: "console.log('saved')" }];
  const saved = snapshot(files);
  assert.equal(validateSnapshot(saved), true);
  assert.equal(validateSnapshot({ ...saved, files: [{ path: "main.js", content: "changed" }] }), false);
  assert.equal(validateSnapshot(snapshot([...files, files[0]])), false);
  assert.equal(isRunPath("src/main.js"), true);
  for (const name of [".env", "src/.git/config", "node_modules/package/index.js", "nested/../main.js"]) {
    assert.equal(isRunPath(name), false);
  }
});

test("queues jobs, scopes input and output, and cancels queued and running sessions", async () => {
  const scheduler = new RunScheduler(({ signal, onOutput, onReady }) => new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve(null), { once: true });
    onOutput("waiting\n");
    onReady((line) => { onOutput(line + "\n"); return true; });
  }), { slots: 1 });
  const plan = snapshot([{ path: "main.js", content: "const fixture = 1;" }]);
  const first = scheduler.add(scope, plan);
  const second = scheduler.add(scope, plan);
  assert.equal(first.status, "running");
  assert.equal(second.status, "queued");
  assert.throws(() => scheduler.add(scope, plan), { status: 429 });
  assert.throws(() => scheduler.find(first.sessionId, { ...scope, actorId: "editor-b" }), { status: 404 });
  assert.throws(() => scheduler.find(first.sessionId, { ...scope, workspaceId: "workspace-b" }), { status: 404 });
  assert.throws(() => scheduler.find(first.sessionId, { ...scope, projectId: "project-b" }), { status: 404 });
  const active = scheduler.find(first.sessionId, scope);
  scheduler.input(active, "sample");
  assert.equal(scheduler.view(active, first.cursor).output, "sample\n");
  scheduler.halt(scheduler.find(second.sessionId, scope), "stopped", "Cancelled while queued.");
  scheduler.halt(active, "stopped", "Cancelled.");
  assert.equal((await completed(scheduler, first.sessionId)).status, "stopped");
  assert.equal((await completed(scheduler, second.sessionId)).status, "stopped");
  assert.equal(active.snapshot, null);
  assert.equal(scheduler.metrics.stopped, 2);
});

test("stops jobs at their deadline and caps their retained output", async () => {
  const runs = new RunScheduler(({ onOutput, signal, onReady }) => new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve(null), { once: true });
    onReady(() => true);
    onOutput(" ".repeat(65 * 1024));
  }), { timeoutMs: 60 });
  const plan = snapshot([{ path: "main.js", content: "" }]);
  const output = await completed(runs, runs.add(scope, plan).sessionId);
  assert.equal(output.status, "error");
  assert.match(output.output, /output limit/);

  const timers = new RunScheduler(({ signal }) => new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve(null), { once: true });
  }), { timeoutMs: 60 });
  assert.equal((await completed(timers, timers.add(scope, plan).sessionId)).status, "timed_out");
});

test("Docker runs saved JavaScript with limits, passes stdin, and removes cancelled containers", {
  skip: !process.env.STAGE6_RUNNER_IMAGE, timeout: 25000
}, async () => {
  const scheduler = new RunScheduler(dockerRunner(process.env.STAGE6_RUNNER_IMAGE));
  const js = [
    'const { value } = require("./lib.js");',
    'console.log("saved:", value, "runner token present:", Boolean(process.env.RUNNER_SERVICE_TOKEN));',
    'require("node:readline").createInterface({ input: process.stdin }).once("line", (line) => {',
    '  console.log("input:", line);',
    '  process.exit(0);',
    "});"
  ].join("\n");
  const plan = snapshot([{ path: "main.js", content: js }, { path: "lib.js", content: "exports.value = 42;" }]);
  async function running(job) {
    for (let attempt = 0; attempt < 100 && runActive(job.status) && job.status !== "running"; attempt++) await delay(50);
    assert.equal(job.status, "running", job.output);
  }

  try {
    const submitted = scheduler.add(scope, plan);
    const first = scheduler.find(submitted.sessionId, scope);
    await running(first);
    const { stdout } = await docker("docker", ["inspect", submitted.sessionId]);
    const [{ HostConfig: host, Config: config }] = JSON.parse(stdout);
    assert.equal(host.NetworkMode, "none");
    assert.equal(host.ReadonlyRootfs, true);
    assert.equal(host.PidsLimit, 32);
    assert.equal(host.NanoCpus, 1_000_000_000);
    assert.equal(host.Memory, 256 * 1024 * 1024);
    assert.equal(config.User, "1000:1000");
    assert.equal(host.Binds?.length ?? 0, 0);
    scheduler.input(first, "hello");
    const output = await completed(scheduler, submitted.sessionId);
    assert.equal(output.status, "exited", output.output);
    assert.equal(output.code, 0, output.output);
    assert.match(output.output, /saved: 42 runner token present: false/);
    assert.match(output.output, /input: hello/);

    const second = scheduler.find(scheduler.add(scope, plan).sessionId, scope);
    await running(second);
    scheduler.halt(second, "stopped", "Stopped by test.");
    assert.equal((await completed(scheduler, second.id)).status, "stopped");
    await assert.rejects(docker("docker", ["inspect", second.id]));
  } finally {
    scheduler.shutdown();
  }
});

test("isolated toolchains run Python, Java, and C++", {
  skip: !process.env.STAGE6_TOOLCHAIN_IMAGE, timeout: 40000
}, async () => {
  const scheduler = new RunScheduler(dockerRunner(process.env.STAGE6_RUNNER_IMAGE, process.env.STAGE6_TOOLCHAIN_IMAGE));
  const fixtures = [
    ["demo.py", 'print("python ready")', "python"],
    ["Demo.java", 'public class Demo { public static void main(String[] args) { System.out.println("java ready"); } }', "java"],
    ["demo.cpp", '#include <iostream>\nint main() { std::cout << "cpp ready\\n"; }', "cpp"]
  ];
  try {
    for (const [entry, content, runtime] of fixtures) {
      const result = await completed(scheduler, scheduler.add(scope, snapshot([{ path: entry, content }], entry)).sessionId);
      assert.equal(result.runtime, runtime);
      assert.equal(result.status, "exited", result.output);
      assert.equal(result.code, 0, result.output);
      assert.match(result.output, new RegExp(runtime + " ready"));
    }
  } finally {
    scheduler.shutdown();
  }
});
