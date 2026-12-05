import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const workspace = "/workspace";
const result = (status, diagnostics) => console.log(JSON.stringify({ status, diagnostics }));
const compiler = "/opt/verifier/node_modules/typescript/bin/tsc";
const resolve = (relativePath) => {
  const absolutePath = path.resolve(workspace, relativePath);
  if (!absolutePath.startsWith(workspace + "/")) throw new Error("Invalid snapshot path");
  return absolutePath;
};

function nearestConfig(filePath, configPaths) {
  for (let directory = path.posix.dirname(filePath); ; directory = path.posix.dirname(directory)) {
    const config = path.posix.join(directory, "tsconfig.json");
    if (configPaths.has(config)) return resolve(config);
    if (directory === ".") return null;
  }
}

async function check(filePaths, snapshotPaths) {
  const checkedConfigs = new Map();
  const compilerArgs = [compiler, "--noEmit", "--noCheck", "false", "--pretty", "false"];
  const runCheck = (args) => run(process.execPath, args, { cwd: workspace, timeout: 10000, maxBuffer: 512 * 1024 });
  const uncovered = [];
  const standaloneTypeScript = [];
  for (const filePath of filePaths) {
    const target = resolve(filePath);
    if (!/\.(?:ts|tsx|mts|cts)$/.test(filePath)) {
      await runCheck(["--check", target]);
      continue;
    }
    const config = nearestConfig(filePath, snapshotPaths);
    if (!config) {
      standaloneTypeScript.push(target);
      continue;
    }
    if (!checkedConfigs.has(config)) {
      const { stdout } = await runCheck([...compilerArgs, "--project", config, "--listFiles"]);
      checkedConfigs.set(config, new Set(stdout.split(/\r?\n/)));
    }
    if (!checkedConfigs.get(config).has(target)) uncovered.push(filePath);
  }
  if (standaloneTypeScript.length) {
    await runCheck([...compilerArgs, "--strict", "--target", "ES2022", "--module", "NodeNext", "--jsx", "preserve",
      ...standaloneTypeScript]);
  }
  return uncovered;
}

try {
  let input = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) input += chunk;
  const { files, filePath, filePaths = [filePath] } = JSON.parse(input);
  for (const file of files) {
    const destination = resolve(file.path);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, file.content, { flag: "wx" });
  }

  try {
    const uncovered = await check(filePaths, new Set(files.map((file) => file.path)));
    if (uncovered.length) result("unavailable", `TypeScript configuration excludes: ${uncovered.join(", ")}`);
    else result("passed", filePaths.length === 1 ? "Static check passed." : `Static checks passed for ${filePaths.length} files.`);
  } catch (error) {
    if (error.killed || typeof error.code !== "number") {
      result("unavailable", "The checker exceeded its time or output limit.");
    } else {
      const diagnostics = [error.stderr, error.stdout].filter(Boolean).join("\n").split(/\r?\n/)
        .filter((line) => !line.startsWith("/") || line.includes(":")).join("\n").trim();
      result("failed", diagnostics.slice(0, 3500) || "The static check failed.");
    }
  }
} catch {
  result("unavailable", "The verification workspace could not be prepared.");
}
