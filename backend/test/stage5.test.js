import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { test } from "node:test";
import { decryptCredential, encryptCredential, vaultMasterKey } from "../security/keyVault.js";
import { WorkspaceService } from "../security/workspaces.js";

const mongoUri = process.env.STAGE4_TEST_MONGODB_URI;

test("workspace credentials are encrypted, rotate independently, and are bound to the workspace", () => {
  const master = vaultMasterKey(randomBytes(32).toString("hex"));
  const value = "unit-test-gemini-key";
  const first = encryptCredential(master, "workspace-one", value);
  const second = encryptCredential(master, "workspace-one", value);
  assert.notEqual(first.revision, second.revision);
  assert.notEqual(first.secret.ciphertext, second.secret.ciphertext);
  assert.ok(!JSON.stringify(first).includes(value));
  assert.equal(decryptCredential(master, "workspace-one", first), value);
  assert.throws(() => decryptCredential(master, "workspace-two", first));
  assert.throws(() => decryptCredential(randomBytes(32), "workspace-one", first));
  assert.throws(() => vaultMasterKey("short"), /64 hexadecimal/);
});

test("workspace roles, audit, quotas, and multi-file apply", { skip: !mongoUri, timeout: 45000 }, async (t) => {
  const dbName = `ninjaclaw_stage5_${randomUUID().replace(/-/g, "")}`;
  const masterKey = randomBytes(32);
  const fakeProvider = `
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
      if (!String(url).startsWith("https://generativelanguage.googleapis.com/")) return originalFetch(url, options);
      if (options.headers["x-goog-api-key"] !== "dummy_gemini_key_for_stage5_checks" ||
          !String(url).includes("/test-multi-model:generateContent")) return new Response(null, { status: 401 });
      const patch = ["<<<<<<< SEARCH", "const n = 1;", "=======", "const n = 2;", ">>>>>>> REPLACE"].join("\\n");
      const text = JSON.stringify(["one.js", "two.js"].map((filePath) => ({ filePath, patch })));
      return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
    };
  `;
  const setup = `data:text/javascript;base64,${Buffer.from(fakeProvider).toString("base64")}`;
  const child = spawn(process.execPath, ["--import", setup, fileURLToPath(new URL("../index.js", import.meta.url))], {
    env: { ...process.env, MONGODB_URI: mongoUri, MONGODB_DB_NAME: dbName, PORT: "4135",
      JWT_SECRET: randomUUID(), GEMINI_API_KEY: "", DIFF_VERIFIER_IMAGE: "", RUNNER_SERVICE_URL: "",
      WORKSPACE_KEY_ENCRYPTION_KEY: masterKey.toString("hex"), GEMINI_MULTI_FILE_MODEL: "test-multi-model" },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  const exited = once(child, "exit");
  const client = new MongoClient(mongoUri);
  const db = client.db(dbName);
  t.after(async () => {
    child.kill();
    await exited;
    try { await db.dropDatabase(); } finally { await client.close(); }
  });

  const baseUrl = "http://127.0.0.1:4135";
  let ready = false;
  for (let attempt = 0; attempt < 70 && !ready; attempt++) {
    ready = await fetch(`${baseUrl}/api/health`).then((response) => response.ok, () => false);
    if (!ready) await delay(100);
  }
  assert.ok(ready, stderr || "Server did not start");

  async function request(method, route, token, body) {
    const response = await fetch(baseUrl + route, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: response.status, data: await response.json() };
  }
  async function register(email) {
    const result = await request("POST", "/api/auth/register", undefined, { name: email, email, password: "test-password" });
    assert.equal(result.status, 201);
    return result.data;
  }

  const owner = await register("owner@example.test");
  const member = await register("member@example.test");
  const created = await request("POST", "/api/projects", owner.token, { name: "Shared project" });
  assert.equal(created.status, 201);
  const projectId = created.data.projects[0].id;
  const route = `/api/projects/${projectId}`;
  for (const filePath of ["one.js", "two.js"]) {
    assert.equal((await request("POST", `${route}/files`, owner.token, { path: filePath, content: "const n = 1;" })).status, 201);
  }

  assert.equal((await request("GET", `${route}/files`, member.token)).status, 404);
  const memberPath = "/api/workspace/members";
  assert.equal((await request("PUT", memberPath, owner.token, { accountId: member.user.id, role: "viewer" })).status, 200);
  assert.equal((await request("GET", "/api/projects", member.token)).data.projects[0].workspaceRole, "viewer");
  assert.equal((await request("GET", `${route}/files`, member.token)).status, 200);
  assert.equal((await request("PUT", `${route}/files`, member.token, { path: "one.js", content: "" })).status, 403);
  assert.equal((await request("POST", "/api/ai/verify-changes", member.token, { projectId })).status, 403);

  const keyPath = "/api/workspace/gemini-key";
  const keyValue = "dummy_gemini_key_for_stage5_checks";
  const key = await request("PUT", keyPath, owner.token, { apiKey: keyValue });
  assert.equal(key.status, 200);
  assert.equal(key.data.configured, true);
  assert.ok(!JSON.stringify(key.data).includes(keyValue));
  const stored = await db.collection("workspaceCredentials").findOne({ _id: owner.user.id });
  assert.ok(!JSON.stringify(stored).includes(keyValue));
  assert.equal(decryptCredential(masterKey, owner.user.id, stored.credential), keyValue);
  assert.equal((await request("GET", "/api/workspace/settings", member.token)).data.key.configured, false);
  assert.equal((await request("PUT", memberPath, owner.token, { accountId: member.user.id, role: "editor" })).status, 200);
  assert.equal((await request("DELETE", route, member.token)).status, 403);
  assert.equal((await request("POST", `${route}/run`, member.token, { path: "one.js" })).status, 503);
  assert.equal((await request("POST", `${route}/run`, owner.token, { path: "one.js" })).status, 503);
  const read = (filename) => request("GET", `${route}/files/content?path=${filename}`, member.token);
  const [one, two] = await Promise.all([read("one.js"), read("two.js")]);
  const proposal = await request("POST", "/api/ai/propose-changes", member.token, {
    projectId, paths: ["one.js", "two.js"], message: "Increase each sample counter to two."
  });
  assert.equal(proposal.status, 200, JSON.stringify(proposal.data));
  assert.deepEqual(proposal.data.changes.map(({ baseRevision }) => baseRevision), [one.data.revision, two.data.revision]);
  const changes = proposal.data.changes.map(({ filePath, baseRevision, patch }) => ({ filePath, baseRevision, patch }));
  await request("DELETE", keyPath, owner.token);

  const verified = await request("POST", "/api/ai/verify-changes", member.token, { projectId, changes });
  assert.equal(verified.status, 200);
  assert.equal(verified.data.status, "unavailable");
  assert.deepEqual((await read("one.js")).data, one.data);
  assert.deepEqual((await read("two.js")).data, two.data);

  assert.equal((await request("PUT", `${route}/files`, member.token, { path: "two.js", content: "const n = 1;" })).status, 200);
  const refreshedTwo = await read("two.js");
  assert.notEqual(refreshedTwo.data.revision, two.data.revision);
  const rejected = await request("POST", "/api/ai/apply-changes", member.token, { projectId, changes });
  assert.equal(rejected.status, 409, JSON.stringify(rejected.data));
  assert.deepEqual((await read("one.js")).data, one.data);
  assert.deepEqual((await read("two.js")).data, refreshedTwo.data);
  const fresh = [changes[0], { ...changes[1], baseRevision: refreshedTwo.data.revision }];
  assert.equal((await request("POST", "/api/ai/apply-changes", member.token, { projectId, changes: fresh })).status, 200);
  assert.equal((await read("one.js")).data.content, "const n = 2;");
  assert.equal((await read("two.js")).data.content, "const n = 2;");

  const { data: audit } = await request("GET", "/api/workspace/audit", owner.token);
  const applied = audit.events.find((event) => event.action === "diff.applied");
  assert.equal(applied.actorId, member.user.id);
  assert.equal(applied.files.length, 2);
  assert.ok(!JSON.stringify(audit).includes("const n"));
  assert.ok(!JSON.stringify(audit).includes(keyValue));
  assert.equal((await request("GET", "/api/workspace/audit", member.token)).data.events.length, 0);
  await request("DELETE", `${memberPath}/${member.user.id}`, owner.token);
  assert.equal((await request("GET", `${route}/files`, member.token)).status, 404);

  const quota = new WorkspaceService(db, { requestsPerMinute: 2, tokensPerMinute: 10, concurrentRequests: 1 });
  let begin;
  let release;
  const started = new Promise((resolve) => { begin = resolve; });
  const finished = new Promise((resolve) => { release = resolve; });
  const first = quota.withBudget("quota-owner", 4, () => { begin(); return finished; });
  await started;
  try {
    await assert.rejects(quota.withBudget("quota-owner", 1, async () => {}), { status: 429 });
  } finally {
    release();
    await first;
  }
  await assert.rejects(quota.withBudget("quota-owner", 7, async () => {}), { status: 429 });
  await quota.withBudget("quota-owner", 6, async () => {});
  await assert.rejects(quota.withBudget("quota-owner", 1, async () => {}), { status: 429 });
});
