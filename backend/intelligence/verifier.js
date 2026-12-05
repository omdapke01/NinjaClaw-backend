import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import path from "node:path";
import { isSensitiveFile } from "./secretScrubber.js";

const maxSnapshotBytes = 4 * 1024 * 1024;
const maxOutputBytes = 24 * 1024;
let activeChecks = 0;

export function fileRevision(file) {
  return createHash("sha256")
    .update(JSON.stringify([file.id, file.revisionId, file.updatedAt, file.content ?? ""]))
    .digest("hex");
}

export function isVerificationPath(value) {
  return typeof value === "string" && value.length <= 512 &&
    value.split("/").every((part) => /^[\w.@$() -]+$/.test(part) && part !== "." && part !== "..") &&
    !value.split("/").includes("node_modules") && !isSensitiveFile(value);
}

function unavailable(diagnostics) {
  return { status: "unavailable", diagnostics };
}

export async function verifyDiff({ files, filePath, patchedContent, image = process.env.DIFF_VERIFIER_IMAGE }) {
  const extension = path.posix.extname(filePath);
  if (![".js", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"].includes(extension)) {
    return unavailable("Verification supports JavaScript and TypeScript files.");
  }
  if (!image) return unavailable("The isolated verifier is not configured.");
  if (activeChecks >= 2) return unavailable("The verifier is busy. Try again shortly.");

  const snapshot = [];
  let snapshotBytes = 0;
  for await (const file of files) {
    if (!isVerificationPath(file.path)) continue;
    const entry = {
      path: file.path,
      content: file.path === filePath ? patchedContent : typeof file.content === "string" ? file.content : ""
    };
    snapshotBytes += Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (snapshot.length >= 1500 || snapshotBytes > maxSnapshotBytes) {
      return unavailable("The workspace exceeds the verification snapshot limit.");
    }
    snapshot.push(entry);
  }
  if (!snapshot.some((file) => file.path === filePath)) return unavailable("The target was missing from the workspace snapshot.");
  if (activeChecks >= 2) return unavailable("The verifier is busy. Try again shortly.");
  const payload = JSON.stringify({ files: snapshot, filePath });

  const container = `ninjaclaw-verify-${randomUUID()}`;
  activeChecks++;
  try {
    return await new Promise((resolve) => {
      const child = spawn("docker", [
        "run", "--rm", "--interactive", "--name", container, "--pull=never",
        "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
        "--user=1000:1000", "--pids-limit=32", "--cpus=1", "--memory=256m", "--memory-swap=256m",
        "--log-driver=none", "--tmpfs", "/workspace:rw,noexec,nosuid,nodev,size=32m,uid=1000,gid=1000",
        image
      ], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });

      let output = "";
      let outputBytes = 0;
      function cancel(message) {
        clearTimeout(timer);
        child.kill();
        const cleanup = spawn("docker", ["rm", "-f", container], { windowsHide: true, stdio: "ignore" });
        cleanup.on("error", () => resolve(unavailable(message)));
        cleanup.on("close", () => resolve(unavailable(message)));
        const cleanupTimer = setTimeout(() => {
          cleanup.kill();
          resolve(unavailable(message));
        }, 3000);
        cleanup.once("close", () => clearTimeout(cleanupTimer));
      }

      let cancelled = false;
      const stop = (message) => {
        if (cancelled) return;
        cancelled = true;
        cancel(message);
      };
      const timer = setTimeout(() => stop("The verifier timed out."), 15000);
      function collect(chunk, isStdout) {
        outputBytes += chunk.length;
        if (outputBytes > maxOutputBytes) return stop("The verifier exceeded its output limit.");
        if (isStdout) output += chunk.toString("utf8");
      }
      child.stdout.on("data", (chunk) => collect(chunk, true));
      child.stderr.on("data", (chunk) => collect(chunk, false));
      child.stdin.on("error", () => {});
      child.stdin.end(payload);
      child.on("error", () => {
        clearTimeout(timer);
        if (!cancelled) resolve(unavailable("The isolated verifier could not start."));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (cancelled) return;
        if (code === 0) {
          try {
            const result = JSON.parse(output);
            if (["passed", "failed", "unavailable"].includes(result.status) && typeof result.diagnostics === "string") {
              return resolve(result);
            }
          } catch {
            // An invalid response is a runner failure.
          }
        }
        resolve(unavailable("The isolated verifier did not return a check result."));
      });
    });
  } finally {
    activeChecks--;
  }
}
