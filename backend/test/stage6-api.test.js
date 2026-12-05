import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { createRunnerApp } from "../runner/server.js";
import { RunScheduler } from "../runner/scheduler.js";
import { dockerRunner } from "../runner/docker.js";
import { runSnapshotId } from "../runner/snapshot.js";
import { test } from "node:test";

const mongoUri = process.env.STAGE4_TEST_MONGODB_URI;

test("the IDE API runs the saved revision through a scoped runner service", { skip: !mongoUri, timeout: 45000 }, async (t) => {
  const runnerToken = randomUUID();
  const observed = [];
  const image = process.env.STAGE6_RUNNER_IMAGE;
  const executor = image ? dockerRunner(image) : ({ signal, onReady, onOutput }) => new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve(null), { once: true });
    onOutput("fixture ready\n");
    onReady(() => true);
  });
  const scheduler = new RunScheduler((job) => { observed.push(job.snapshot); return executor(job); });
  const runner = createRunnerApp({ token: runnerToken, scheduler }).listen(0, "127.0.0.1");
  await once(runner, "listening");
  const runnerUrl = `http://127.0.0.1:${runner.address().port}`;

  const dbName = `ninjaclaw_stage6_${randomUUID().replace(/-/g, "")}`;
  const child = spawn(process.execPath, [fileURLToPath(new URL("../index.js", import.meta.url))], {
    env: { ...process.env, NODE_ENV: "production", MONGODB_URI: mongoUri, MONGODB_DB_NAME: dbName, PORT: "4136",
      JWT_SECRET: randomUUID(), RUNNER_SERVICE_URL: runnerUrl, RUNNER_SERVICE_TOKEN: runnerToken, GEMINI_API_KEY: "" },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  const exited = once(child, "exit");
  t.after(async () => {
    child.kill();
    await exited;
    scheduler.shutdown();
    await new Promise((resolve) => runner.close(resolve));
    const client = new MongoClient(mongoUri);
    try { await client.db(dbName).dropDatabase(); } finally { await client.close(); }
  });

  const baseUrl = "http://127.0.0.1:4136";
  let healthy = false;
  for (let attempt = 0; attempt < 80 && !healthy; attempt++) {
    healthy = await fetch(baseUrl + "/api/health").then((response) => response.ok, () => false);
    if (!healthy) await delay(100);
  }
  assert.ok(healthy, stderr || "Backend did not become healthy");
  assert.equal((await fetch(runnerUrl + "/metrics")).status, 401);

  async function request(method, route, token, body) {
    const response = await fetch(baseUrl + route, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: response.status, data: await response.json() };
  }

  async function register(email) {
    const registration = await request("POST", "/api/auth/register", undefined, { name: email, email, password: "test-password" });
    assert.equal(registration.status, 201);
    return registration.data;
  }

  const owner = await register("runner-owner@example.test");
  const editor = await register("runner-editor@example.test");
  const viewer = await register("runner-viewer@example.test");
  const project = await request("POST", "/api/projects", owner.token, { name: "Sandbox fixture" });
  assert.equal(project.status, 201);
  const projectId = project.data.projects[0].id;
  const route = `/api/projects/${projectId}`;
  for (const [account, role] of [[editor, "editor"], [viewer, "viewer"]]) {
    assert.equal((await request("PUT", "/api/workspace/members", owner.token, { accountId: account.user.id, role })).status, 200);
  }

  const content = [
    'console.log("fixture ready");',
    'require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => console.log("echo:", line));'
  ].join("\n");
  for (const file of [
    { path: "main.js", content: "" },
    { path: ".env", content: "TEST_ONLY=example" },
    { path: "lib.js", content: "exports.number = 1;" }
  ]) assert.equal((await request("POST", `${route}/files`, owner.token, file)).status, 201);
  const saved = await request("PUT", `${route}/files`, editor.token, { path: "main.js", content });
  assert.equal(saved.status, 200);
  assert.equal((await request("POST", `${route}/run`, viewer.token, { path: "main.js" })).status, 403);
  assert.equal((await request("POST", `${route}/run`, editor.token, { path: "main.js", expectedRevision: "f".repeat(64) })).status, 409);
  assert.equal(observed.length, 0);

  const run = await request("POST", `${route}/run`, editor.token, { path: "main.js", expectedRevision: saved.data.revision });
  assert.equal(run.status, 202, JSON.stringify(run.data));
  const statusRoute = `${route}/run/${run.data.sessionId}`;
  const savedFiles = [{ path: "lib.js", content: "exports.number = 1;" }, { path: "main.js", content }];
  assert.deepEqual(observed[0].files, savedFiles);
  assert.equal(run.data.snapshotId, runSnapshotId(savedFiles, "main.js"));
  assert.equal((await request("GET", statusRoute, owner.token)).status, 404);

  let current;
  for (let attempt = 0; attempt < 100; attempt++) {
    current = await request("GET", statusRoute, editor.token);
    if (current.data.status === "running" && current.data.output.includes("fixture ready")) break;
    await delay(50);
  }
  assert.equal(current.data.status, "running", current.data.output);
  assert.match(current.data.output, /fixture ready/);
  assert.equal((await request("POST", `${route}/terminal/input`, editor.token, { sessionId: run.data.sessionId, input: "hello" })).status, 200);
  assert.equal((await request("POST", `${route}/terminal/stop`, owner.token, { sessionId: run.data.sessionId })).status, 404);
  assert.equal((await request("POST", `${route}/terminal/stop`, editor.token, { sessionId: run.data.sessionId })).status, 200);
  for (let attempt = 0; attempt < 100; attempt++) {
    current = await request("GET", statusRoute, editor.token);
    if (current.data.status === "stopped") break;
    await delay(30);
  }
  assert.equal(current.data.status, "stopped");
});
