import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const workspace = "/workspace";
const result = (status, diagnostics) => console.log(JSON.stringify({ status, diagnostics }));

try {
  let input = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) input += chunk;
  const { files, filePath } = JSON.parse(input);
  const resolve = (relativePath) => {
    const absolutePath = path.resolve(workspace, relativePath);
    if (!absolutePath.startsWith(workspace + "/")) throw new Error("Invalid snapshot path");
    return absolutePath;
  };
  for (const file of files) {
    const destination = resolve(file.path);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, file.content, { flag: "wx" });
  }

  const target = resolve(filePath);
  const isTypeScript = /\.(?:ts|tsx|mts|cts)$/.test(filePath);
  const configPaths = new Set(files.map((file) => file.path));
  let config = path.posix.dirname(filePath);
  while (config !== "." && !configPaths.has(`${config}/tsconfig.json`)) config = path.posix.dirname(config);
  const configPath = config === "." ? "tsconfig.json" : `${config}/tsconfig.json`;
  const args = isTypeScript
    ? ["/opt/verifier/node_modules/typescript/bin/tsc", "--noEmit", "--noCheck", "false", "--pretty", "false",
        ...(configPaths.has(configPath)
          ? ["--project", resolve(configPath), "--listFiles"]
          : ["--strict", "--target", "ES2022", "--module", "NodeNext", "--jsx", "preserve", target])]
    : ["--check", target];

  try {
    const { stdout } = await run(process.execPath, args, { cwd: workspace, timeout: 10000, maxBuffer: 512 * 1024 });
    if (isTypeScript && configPaths.has(configPath) && !stdout.split(/\r?\n/).includes(target)) {
      result("unavailable", "The TypeScript project configuration does not include this file.");
    } else {
      result("passed", isTypeScript ? "TypeScript type check passed." : "JavaScript syntax check passed.");
    }
  } catch (error) {
    if (error.killed || typeof error.code !== "number") {
      result("unavailable", "The checker exceeded its time or output limit.");
    } else {
      const diagnostics = [error.stderr, error.stdout]
        .filter(Boolean).join("\n").split(/\r?\n/).filter((line) => !line.startsWith("/")).join("\n").trim();
      result("failed", diagnostics.slice(0, 3500) || "The static check failed.");
    }
  }
} catch {
  result("unavailable", "The verification workspace could not be prepared.");
}
