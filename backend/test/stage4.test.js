import assert from "node:assert/strict";
import { after, test } from "node:test";
import { astWorkerPool } from "../intelligence/astWorkerPool.js";
import { contextOrchestrator } from "../intelligence/contextOrchestrator.js";
import { projectGraphKey, projectGraphs } from "../intelligence/dependencyGraph.js";
import { applyDiffHunks, extractDiffHunks } from "../intelligence/diffEngine.js";
import { StyleService } from "../intelligence/styleService.js";
import { scrubSecrets } from "../intelligence/secretScrubber.js";
import { fileRevision, verifyDiff } from "../intelligence/verifier.js";

after(() => astWorkerPool.terminate());

function patch(search, replace) {
  return `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;
}

test("diffs match whole lines uniquely and preserve CRLF", () => {
  const { hunks } = extractDiffHunks(patch("const n = 1;", "const n = 2;"));
  assert.equal(applyDiffHunks("const n = 1;\r\n", hunks).patchedContent, "const n = 2;\r\n");
  assert.equal(applyDiffHunks("const n = 1; // comment\n", hunks).ok, false);
  assert.match(applyDiffHunks("const n = 1;\nconst n = 1;\n", hunks).error, /more than once/);
  const second = extractDiffHunks(patch("missing", "value")).hunks;
  assert.equal(applyDiffHunks("const n = 1;\n", [...hunks, ...second]).ok, false);
  assert.equal(extractDiffHunks(patch("a", "b") + "\n<<<<<<< SEARCH\nc").hasDiff, false);
  assert.equal(extractDiffHunks("FILE: first.js\n" + patch("a", "b")).hasDiff, false);
  const deletion = extractDiffHunks(patch("remove me", "")).hunks;
  assert.equal(applyDiffHunks("keep me\nremove me\n", deletion).patchedContent, "keep me\n");
});

test("redaction covers serialized settings as well as source assignments", () => {
  const value = "example-password";
  assert.doesNotMatch(scrubSecrets(JSON.stringify({ password: value })), /example-password/);
  assert.doesNotMatch(scrubSecrets(`const password = "${value}";`), /example-password/);
});

test("workers extract symbols for C++ and TSX", async () => {
  const cpp = await astWorkerPool.parseFile("sample.cpp", "int add(int a, int b) { return a + b; }");
  assert.ok(cpp.nodes.some((node) => node.type === "function"));
  const tsx = await astWorkerPool.parseFile("sample.tsx", "export function Sample() { return <div>Hello</div>; }");
  assert.ok(tsx.nodes.some((node) => node.symbolPath === "Sample"));
});

test("hydration builds isolated project graphs and removes deleted dependencies", async () => {
  const workspaces = new Map([
    ["alpha", [
      { path: "index.js", content: "import { alphaDependency } from './dep.js';" },
      { path: "dep.js", content: "export function alphaDependency() { return 1; }" }
    ]],
    ["beta", [
      { path: "index.js", content: "import { betaDependency } from './dep.js';" },
      { path: "dep.js", content: "export function betaDependency() { return 2; }" }
    ]]
  ]);
  const style = new StyleService({
    filesCollection: { find: ({ projectId }) => ({ toArray: async () => workspaces.get(projectId) }) }
  });
  const prompt = (id) => contextOrchestrator.buildOrchestratedPrompt({
    project: { id, ownerId: id },
    activeFilePath: "index.js",
    activeFileContent: "export const example = 1;",
    message: "Review the code"
  }).fullPrompt;
  await Promise.all([style.hydrateProject("alpha", "alpha"), style.hydrateProject("beta", "beta")]);
  assert.match(prompt("alpha"), /alphaDependency/);
  assert.doesNotMatch(prompt("alpha"), /betaDependency/);
  const graph = projectGraphs.get(projectGraphKey("alpha", "alpha"));
  await style.hydrateProject("alpha", "alpha");
  assert.equal(graph, projectGraphs.get(projectGraphKey("alpha", "alpha")));
  workspaces.get("alpha").pop();
  await style.hydrateProject("alpha", "alpha");
  assert.doesNotMatch(prompt("alpha"), /alphaDependency/);
  assert.match(prompt("beta"), /betaDependency/);
});

test("revisions change when content or file identity changes", () => {
  const file = { id: "one", updatedAt: "2026-12-05", content: "initial" };
  assert.equal(fileRevision(file), fileRevision({ ...file }));
  assert.notEqual(fileRevision(file), fileRevision({ ...file, content: "edited" }));
  assert.notEqual(fileRevision(file), fileRevision({ ...file, id: "recreated" }));
});

test("verification fails closed without the isolated runner", async () => {
  const verification = await verifyDiff({ files: [], filePath: "index.js", patchedContent: "", image: "" });
  assert.equal(verification.status, "unavailable");
});

test("isolated checker verifies JavaScript and TypeScript snapshots", {
  skip: !process.env.DIFF_VERIFIER_IMAGE
}, async () => {
  for (const [filePath, valid, invalid] of [
    ["index.js", "const value = 1;", "const value = ;"],
    ["src/index.ts", "const value: number = 1;", 'const value: number = "wrong";']
  ]) {
    const files = [{ path: filePath, content: invalid }];
    const pass = await verifyDiff({ files, filePath, patchedContent: valid });
    assert.equal(pass.status, "passed", pass.diagnostics);
    const fail = await verifyDiff({ files, filePath, patchedContent: invalid });
    assert.equal(fail.status, "failed", fail.diagnostics);
    assert.equal(files[0].content, invalid);
  }
});

test("isolated checker verifies related changes in one workspace snapshot", {
  skip: !process.env.DIFF_VERIFIER_IMAGE
}, async () => {
  const files = [
    { path: "value.ts", content: "export const value = 1;" },
    { path: "consumer.ts", content: 'import { value } from "./value.js"; export const next: number = value;' }
  ];
  const value = ["value.ts", 'export const value = "ready";'];
  const consumer = ["consumer.ts", 'import { value } from "./value.js"; export const next: string = value;'];
  const together = await verifyDiff({ files, patches: new Map([value, consumer]) });
  assert.equal(together.status, "passed", together.diagnostics);
  const alone = await verifyDiff({ files, patches: new Map([consumer]) });
  assert.equal(alone.status, "failed", alone.diagnostics);
});
