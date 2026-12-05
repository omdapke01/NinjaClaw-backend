import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { test } from "node:test";
import {
  CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectVersionsCommand,
  PutBucketVersioningCommand, S3Client
} from "@aws-sdk/client-s3";
import { DurableRuns } from "../runner/durable.js";
import { SnapshotStore } from "../runner/snapshotStore.js";
import { runSnapshotId } from "../runner/snapshot.js";

const redisUrl = process.env.STAGE6_TEST_REDIS_URL;
const externalEndpoint = process.env.STAGE6_TEST_S3_ENDPOINT;

async function startS3Fixture() {
  const objects = new Map();
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const key = decodeURIComponent(url.pathname);
    if (request.method === "PUT" && (url.searchParams.has("versioning") || key.split("/").filter(Boolean).length === 1)) {
      for await (const _chunk of request) { /* consume bucket configuration */ }
      return response.end();
    }
    if (request.method === "PUT") {
      if (request.headers["if-none-match"] !== "*" || objects.has(key)) {
        response.statusCode = 412;
        return response.end();
      }
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const version = randomUUID();
      objects.set(key, { version, body: Buffer.concat(chunks) });
      response.setHeader("x-amz-version-id", version);
      return response.end();
    }
    const object = objects.get(key);
    if (request.method !== "GET" || !object || url.searchParams.get("versionId") !== object.version) {
      response.statusCode = 404;
      return response.end();
    }
    response.setHeader("Content-Length", object.body.length);
    response.setHeader("x-amz-version-id", object.version);
    response.end(object.body);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, endpoint: `http://127.0.0.1:${server.address().port}` };
}

test("durable runs survive an API restart and recover the exact version after worker loss", {
  skip: !redisUrl, timeout: 45000
}, async (t) => {
  const fixtureStore = externalEndpoint ? null : await startS3Fixture();
  const endpoint = externalEndpoint || fixtureStore.endpoint;
  if (fixtureStore) t.after(() => new Promise((resolve) => fixtureStore.server.close(resolve)));
  const keyPrefix = `runner-test-${randomUUID()}`;
  const bucket = keyPrefix;
  const client = new S3Client({ endpoint, forcePathStyle: true, region: "us-east-1" });
  const scope = { workspaceId: "workspace-test", actorId: "editor-test", projectId: "project-test" };
  const instances = [];
  let child;
  let exited;
  const workers = { lockDuration: 3000, stalledInterval: 500 };
  const make = (opts) => {
    const store = new SnapshotStore({ bucket, endpoint, client: new S3Client({ endpoint, forcePathStyle: true, region: "us-east-1" }) });
    const registry = new DurableRuns({ redisUrl, store, keyPrefix, workerOptions: workers, ...opts });
    instances.push(registry);
    return registry;
  };

  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await exited;
    }
    const last = instances.pop();
    if (last) {
      await last.worker?.close();
      await last.queue.obliterate({ force: true });
      const keys = await last.redis.keys(`{${keyPrefix}}:*`);
      if (keys.length) await last.redis.del(...keys);
      await last.shutdown();
    }
    await Promise.allSettled(instances.map((instance) => instance.shutdown()));
    if (externalEndpoint) {
      const listing = await client.send(new ListObjectVersionsCommand({ Bucket: bucket }));
      const objects = [...(listing.Versions ?? []), ...(listing.DeleteMarkers ?? [])]
        .map(({ Key, VersionId }) => ({ Key, VersionId }));
      if (objects.length) await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects } }));
      await client.send(new DeleteBucketCommand({ Bucket: bucket }));
    }
    client.destroy();
  });
  await client.send(new PutBucketVersioningCommand({ Bucket: bucket, VersioningConfiguration: { Status: "Enabled" } }));

  const before = make({ workerEnabled: false });
  await before.start();
  const files = [{ path: "main.js", content: 'console.log("saved and versioned");' }];
  const snapshot = { files, entry: "main.js", snapshotId: runSnapshotId(files, "main.js") };
  const submitted = await before.submit(scope, snapshot);
  assert.equal(submitted.status, "queued");
  const source = (await before.queue.getJob(submitted.sessionId)).data.reference;
  assert.ok(source.versionId);
  await before.shutdown();
  instances.pop();

  const after = make({ workerEnabled: false });
  await after.start();
  assert.equal((await after.read(submitted.sessionId, scope)).status, "queued");
  await assert.rejects(after.read(submitted.sessionId, { ...scope, actorId: "another-user" }), { status: 404 });

  const fixture = `
    import { DurableRuns } from "./runner/durable.js";
    import { SnapshotStore } from "./runner/snapshotStore.js";
    const runs = new DurableRuns({
      redisUrl: process.env.STAGE6_TEST_REDIS_URL,
      keyPrefix: process.env.RUNNER_TEST_PREFIX,
      store: new SnapshotStore({ bucket: process.env.RUNNER_TEST_PREFIX, endpoint: process.env.STAGE6_TEST_S3_ENDPOINT }),
      workerOptions: { lockDuration: 3000, stalledInterval: 500 },
      execute: ({ onReady, onOutput }) => new Promise(() => {
        onReady(() => true);
        onOutput("first worker started\\n");
      })
    });
    await runs.start();
  `;
  child = spawn(process.execPath, ["--input-type=module", "-e", fixture], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { ...process.env, RUNNER_TEST_PREFIX: keyPrefix, STAGE6_TEST_S3_ENDPOINT: endpoint },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  exited = once(child, "exit");
  async function until(predicate) {
    for (let iteration = 0; iteration < 120; iteration++) {
      const current = await after.read(submitted.sessionId, scope);
      if (predicate(current)) return current;
      if (current.status === "error") assert.fail(current.output);
      await delay(100);
    }
    assert.fail(stderr || "Timed out waiting for the durable run");
  }
  await until((state) => state.status === "running" && state.output.includes("first worker started"));
  child.kill("SIGKILL");
  await exited;

  const replacement = make({ execute: async ({ snapshot: recovered, onOutput, onReady }) => {
    assert.deepEqual(recovered, snapshot);
    onReady(() => true);
    onOutput("replacement worker completed saved snapshot\n");
    return 0;
  } });
  await replacement.start();
  const result = await until((state) => state.status === "exited");
  assert.equal(result.snapshotId, snapshot.snapshotId);
  assert.equal(result.code, 0);
  assert.match(result.output, /first worker started/);
  assert.match(result.output, /replacement worker completed saved snapshot/);
  await after.shutdown();
  instances.splice(instances.indexOf(after), 1);
});
