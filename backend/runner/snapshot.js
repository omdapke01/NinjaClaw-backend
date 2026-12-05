import { createHash } from "node:crypto";
import path from "node:path";
import { isSensitiveFile } from "../intelligence/secretScrubber.js";

export const maxSnapshotBytes = 4 * 1024 * 1024;
export const maxSnapshotFiles = 1500;
const runtimes = new Map([
  [".js", "javascript"], [".mjs", "javascript"], [".cjs", "javascript"],
  [".py", "python"], [".java", "java"], [".cpp", "cpp"], [".cc", "cpp"], [".cxx", "cpp"]
]);

export function isRunPath(value) {
  if (typeof value !== "string" || value.length > 512 || isSensitiveFile(value)) return false;
  return value.split("/").every((part) => /^[\p{L}\p{N}\p{M}_.@ $()+-]+$/u.test(part) &&
    ![".", "..", ".git", ".ninjaclaw", "node_modules"].includes(part.toLowerCase()));
}

export function sandboxRuntime(value) {
  return typeof value === "string" ? runtimes.get(path.posix.extname(value).toLowerCase()) : undefined;
}

export function runSnapshotId(files, entry) {
  return createHash("sha256").update(JSON.stringify({ files, entry })).digest("hex");
}

export function validateSnapshot({ files, entry, snapshotId }) {
  if (!sandboxRuntime(entry) || !isRunPath(entry) || !Array.isArray(files) || files.length > maxSnapshotFiles) return false;
  const paths = new Set();
  let bytes = 0;
  for (const file of files) {
    if (!isRunPath(file?.path) || typeof file.content !== "string" || paths.has(file.path)) return false;
    paths.add(file.path);
    bytes += Buffer.byteLength(JSON.stringify(file)) + 1;
    if (bytes > maxSnapshotBytes) return false;
  }
  return paths.has(entry) && runSnapshotId(files, entry) === snapshotId;
}

export function sameScope(a, b) {
  return a?.actorId === b?.actorId && a?.workspaceId === b?.workspaceId && a?.projectId === b?.projectId;
}

export const runActive = (status) => ["queued", "starting", "running", "stopping"].includes(status);
