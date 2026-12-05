import "dotenv/config";
import { createHash, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import express from "express";
import { dockerRunner } from "./docker.js";
import { RunError, RunScheduler } from "./scheduler.js";
import { maxSnapshotBytes, validateSnapshot } from "./snapshot.js";

function tokenDigest(value) {
  return createHash("sha256").update(value).digest();
}

function validScope(scope) {
  return ["actorId", "workspaceId", "projectId"].every((key) =>
    typeof scope?.[key] === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(scope[key])
  );
}

export function createRunnerApp({ token, scheduler }) {
  if (typeof token !== "string" || token.length < 32) throw new Error("RUNNER_SERVICE_TOKEN must contain at least 32 characters.");
  const expected = tokenDigest(token);
  const app = express();
  app.disable("x-powered-by");
  app.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  app.use((request, response, next) => {
    const supplied = request.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!supplied || !timingSafeEqual(expected, tokenDigest(supplied))) {
      return response.status(401).json({ message: "Runner service authentication required." });
    }
    next();
  });
  app.use(express.json({ limit: maxSnapshotBytes + 8192, inflate: false }));

  app.get("/health", (_request, response) => response.json({ ok: true }));
  app.get("/metrics", (_request, response) => response.json({
    ...scheduler.metrics, running: scheduler.active, queued: scheduler.waiting.length
  }));

  app.post("/v1/runs", (request, response) => {
    const { scope, snapshot } = request.body ?? {};
    if (!validScope(scope) || !snapshot || !validateSnapshot(snapshot)) {
      throw new RunError(400, "A valid workspace scope and saved program snapshot are required.");
    }
    response.status(202).json(scheduler.add(scope, snapshot));
  });

  app.post("/v1/runs/:id/:action", (request, response) => {
    const { action, id } = request.params;
    if (!["status", "input", "cancel"].includes(action)) throw new RunError(404, "Run operation not found.");
    const { scope, cursor, input } = request.body ?? {};
    if (!validScope(scope)) throw new RunError(400, "A valid workspace scope is required.");
    const job = scheduler.find(id, scope);
    if (action === "input") scheduler.input(job, input);
    if (action === "cancel") scheduler.halt(job, "stopped", "Execution stopped.");
    response.json(scheduler.view(job, cursor));
  });

  app.use((error, _request, response, _next) => {
    if (error instanceof RunError) return response.status(error.status).json({ message: error.message });
    if (error.status === 413) return response.status(413).json({ message: "The workspace snapshot is too large." });
    if (error.status === 400) return response.status(400).json({ message: "Invalid request body." });
    console.error("Runner request failed", { type: error.name });
    response.status(500).json({ message: "The runner could not complete the request." });
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const scheduler = new RunScheduler(dockerRunner(process.env.RUNNER_IMAGE, process.env.RUNNER_TOOLCHAIN_IMAGE));
  const host = process.env.RUNNER_HOST || "127.0.0.1";
  const port = Number(process.env.RUNNER_PORT || 4100);
  const app = createRunnerApp({ token: process.env.RUNNER_SERVICE_TOKEN, scheduler });
  const server = app.listen(port, host, () => console.log(`Sandbox runner listening on ${host}:${port}`));
  const shutdown = () => {
    scheduler.shutdown();
    server.close();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
