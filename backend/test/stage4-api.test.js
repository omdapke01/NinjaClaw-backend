import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { test } from "node:test";

const mongoUri = process.env.STAGE4_TEST_MONGODB_URI;

test("verify preserves the saved file and apply rejects stale revisions", { skip: !mongoUri, timeout: 30000 }, async (t) => {
  const dbName = `ninjaclaw_stage4_${randomUUID().replace(/-/g, "")}`;
  const service = spawn(process.execPath, [fileURLToPath(new URL("../index.js", import.meta.url))], {
    env: { ...process.env, MONGODB_URI: mongoUri, MONGODB_DB_NAME: dbName, PORT: "4134",
      JWT_SECRET: randomUUID(), GEMINI_API_KEY: "", DIFF_VERIFIER_IMAGE: "" },
    stdio: "ignore"
  });
  const exited = once(service, "exit");
  t.after(async () => {
    service.kill();
    await exited;
    const client = new MongoClient(mongoUri);
    try { await client.db(dbName).dropDatabase(); } finally { await client.close(); }
  });

  const baseUrl = "http://127.0.0.1:4134";
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    ready = await fetch(`${baseUrl}/api/health`).then((response) => response.ok, () => false);
    if (!ready) await delay(100);
  }
  assert.ok(ready, "Backend did not become healthy");

  async function request(method, route, body, token) {
    const response = await fetch(baseUrl + route, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: response.status, data: await response.json() };
  }
  const registration = await request("POST", "/api/auth/register", {
    name: "Stage Four", email: "stage4@example.test", password: "stage4-test-password"
  });
  assert.equal(registration.status, 201);
  const { token } = registration.data;
  const project = await request("POST", "/api/projects", { name: "Fixture" }, token);
  assert.equal(project.status, 201);
  const projectId = project.data.projects[0].id;
  const route = `/api/projects/${projectId}/files`;
  const initial = { path: "index.js", content: "const count = 1;" };
  assert.equal((await request("POST", route, initial, token)).status, 201);

  const read = () => request("GET", `${route}/content?path=index.js`, undefined, token);
  const { data: original } = await read();
  const candidate = {
    projectId, filePath: initial.path, baseRevision: original.revision,
    patch: "<<<<<<< SEARCH\nconst count = 1;\n=======\nconst count = 2;\n>>>>>>> REPLACE"
  };
  const verified = await request("POST", "/api/ai/verify-diff", candidate, token);
  assert.equal(verified.status, 200);
  assert.equal(verified.data.status, "unavailable");
  assert.deepEqual((await read()).data, original);
  const accepted = await request("POST", "/api/ai/apply-diff", candidate, token);
  assert.equal(accepted.status, 200);
  assert.equal((await read()).data.content, "const count = 2;");
  assert.equal((await request("POST", "/api/ai/apply-diff", candidate, token)).status, 409);
  assert.equal((await request("POST", "/api/ai/verify-diff", candidate, token)).status, 409);
});
