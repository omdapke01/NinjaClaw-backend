import { execFile, spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { promisify } from "node:util";
import { sandboxRuntime } from "./snapshot.js";

const docker = promisify(execFile);
const readyMarker = "NINJACLAW_RUN_READY\n";

export function dockerRunner(image, toolchainImage) {
  const validImage = /^[a-zA-Z0-9][a-zA-Z0-9/_.:@-]{0,240}$/;
  if (!validImage.test(image ?? "") || (toolchainImage && !validImage.test(toolchainImage))) {
    throw new Error("Runner image names must be valid image references.");
  }
  return async ({ runId, snapshot, signal, onOutput, onReady }) => {
    const runtime = sandboxRuntime(snapshot.entry);
    const selectedImage = runtime === "javascript" ? image : toolchainImage;
    if (!selectedImage) {
      onOutput(`Isolated ${runtime} execution is unavailable. Configure the runner toolchain image.\n`);
      return null;
    }
    const buildMount = ["java", "cpp"].includes(runtime)
      ? ["--tmpfs", `/build:rw,${runtime === "cpp" ? "exec" : "noexec"},nosuid,nodev,size=32m,uid=1000,gid=1000`]
      : [];
    let started = false;
    let attempted = false;
    try {
      if (signal.aborted) return null;
      attempted = true;
      await docker("docker", [
        "create", "--name", runId, "--label", "com.ninjaclaw.sandbox=run", "--pull=never", "--interactive", "--rm",
        "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
        "--user=1000:1000", "--pids-limit=32", "--cpus=1", "--memory=256m", "--memory-swap=256m",
        "--log-driver=none", "--tmpfs", "/workspace:rw,noexec,nosuid,nodev,size=32m,uid=1000,gid=1000",
        ...buildMount, selectedImage
      ], { timeout: 5000, windowsHide: true });

      if (signal.aborted) return null;
      return await new Promise((resolve, reject) => {
        const child = spawn("docker", ["start", "--attach", "--interactive", runId], { windowsHide: true });
        const stdout = new StringDecoder("utf8");
        const stderr = new StringDecoder("utf8");
        let pending = "";
        const abort = () => child.kill("SIGKILL");
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();

        child.stdout.on("data", (chunk) => onOutput(stdout.write(chunk)));
        child.stderr.on("data", (chunk) => {
          const text = stderr.write(chunk);
          if (started) return onOutput(text);
          pending += text;
          const ready = pending.indexOf(readyMarker);
          if (ready !== -1) {
            started = true;
            onReady((line) => {
              if (!child.stdin.writable || child.stdin.destroyed) return false;
              child.stdin.write(line + "\n");
              return true;
            });
            onOutput(pending.slice(0, ready) + pending.slice(ready + readyMarker.length));
            pending = "";
          } else if (pending.length > readyMarker.length) {
            onOutput(pending.slice(0, -readyMarker.length));
            pending = pending.slice(-readyMarker.length);
          }
        });
        child.stdin.on("error", () => {});
        child.stdin.write(JSON.stringify({ files: snapshot.files, entry: snapshot.entry, runtime }) + "\n");
        child.once("error", reject);
        child.once("close", (code) => {
          signal.removeEventListener("abort", abort);
          onOutput(stdout.end());
          onOutput(pending + stderr.end());
          if (signal.aborted) resolve(null);
          else if (started) resolve(code);
          else reject(new Error("The sandbox image could not start the saved program."));
        });
      });
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    } finally {
      if (attempted) {
        // A successfully exited container may already have been removed by Docker.
        await docker("docker", ["rm", "-f", runId], { timeout: 3000, windowsHide: true }).catch(() => {});
      }
    }
  };
}
