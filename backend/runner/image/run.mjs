import { once } from "node:events";
import { createInterface } from "node:readline";
import { execFile, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const workspace = "/workspace";
const execute = promisify(execFile);
const environment = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: workspace, TMPDIR: workspace };
const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
const deadline = setTimeout(() => {
  console.error("Execution reached its time limit.");
  process.exit(124);
}, 20_000);
try {
  const [line] = await once(input, "line");
  const { files, entry, runtime } = JSON.parse(line);
  const savedEntry = files.find((file) => file.path === entry);
  if (!savedEntry) throw new Error("Missing entry point");
  function workspacePath(file) {
    const absolute = path.resolve(workspace, file);
    if (!absolute.startsWith(workspace + "/")) throw new Error("Invalid workspace path");
    return absolute;
  }
  for (const file of files) {
    const target = workspacePath(file.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.content, { flag: "wx" });
  }

  const target = workspacePath(entry);
  const cwd = path.dirname(target);
  const compile = async (command, args) => {
    const { stdout, stderr } = await execute(command, args, {
      cwd, env: environment, timeout: 12000, maxBuffer: 48 * 1024
    });
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);
  };
  let command;
  let args;
  if (runtime === "javascript") {
    [command, args] = [process.execPath, [target]];
  } else if (runtime === "python") {
    [command, args] = ["python3", ["-B", "-u", target]];
  } else if (runtime === "java") {
    const javaPackage = savedEntry.content.match(/^\s*package\s+([A-Za-z_$][\w$.]*)\s*;/m)?.[1];
    const classFile = path.basename(target, ".java");
    if (!/^[A-Za-z_$][\w$]*$/.test(classFile)) throw new Error("Invalid Java class name");
    const className = [javaPackage, classFile].filter(Boolean).join(".");
    await compile("javac", ["-J-Xmx64m", "-J-XX:ActiveProcessorCount=1", "-d", "/build", "-sourcepath", workspace, target]);
    [command, args] = ["java", ["-Xmx64m", "-XX:ActiveProcessorCount=1", "-cp", "/build", className]];
  } else if (runtime === "cpp") {
    await compile("g++", ["-std=c++17", target, "-o", "/build/program"]);
    [command, args] = ["/build/program", []];
  } else {
    throw new Error("Unsupported runtime");
  }
  const child = spawn(command, args, { cwd, env: environment, stdio: ["pipe", "inherit", "inherit"] });
  await once(child, "spawn");
  process.stderr.write("NINJACLAW_RUN_READY\n");
  input.on("line", (command) => child.stdin.write(command + "\n"));
  input.once("close", () => child.stdin.end());
  child.stdin.on("error", () => {});
  const [code] = await once(child, "exit");
  process.exitCode = code ?? 1;
} catch (error) {
  if (error.stdout) process.stdout.write(error.stdout);
  if (error.stderr) process.stderr.write(error.stderr);
  console.error("The sandbox could not prepare, compile, or start the saved program.");
  process.exitCode = 125;
} finally {
  clearTimeout(deadline);
  input.close();
  process.stdin.destroy();
}
