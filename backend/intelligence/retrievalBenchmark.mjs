import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DependencyGraph } from "./dependencyGraph.js";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const topK = 3;
const dimensions = 256;

const cases = [
  { name: "NinjaClaw", root: projectRoot, paths: ["backend/index.js", "backend/runner", "backend/intelligence", "frontend/src"],
    queries: [
      ["persist queued execution with an object snapshot", ["backend/runner/durable.js", "backend/runner/snapshotStore.js"]],
      ["compare workspace revisions before accepting AI changes", ["backend/index.js", "frontend/src/components/ChangeSetReview.tsx"]],
      ["remove secrets from model prompts", ["backend/intelligence/secretScrubber.js", "backend/intelligence/contextOrchestrator.js"]]
    ] },
  { name: "Express", root: path.join(projectRoot, "node_modules/express"), paths: ["lib"],
    queries: [
      ["read and normalize request media type header", ["lib/request.js"]],
      ["send downloadable file response", ["lib/response.js"]],
      ["render a template using the configured view engine", ["lib/view.js", "lib/application.js"]]
    ] },
  { name: "BullMQ", root: path.join(projectRoot, "node_modules/bullmq/dist/esm"), paths: ["classes", "utils"],
    queries: [
      ["recover a stalled worker job", ["classes/worker.js", "classes/lock-manager.js"]],
      ["choose the retry backoff strategy", ["classes/backoffs.js", "classes/job.js"]],
      ["scheduled repeating jobs next execution", ["classes/job-scheduler.js", "classes/repeat.js"]]
    ] }
];

const stopWords = new Set(["a", "after", "an", "and", "for", "from", "in", "is", "of", "on", "or", "the", "to", "using", "with"]);
function tokenize(text) {
  return (text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().match(/[a-z0-9]{2,}/g) ?? [])
    .filter((term) => !stopWords.has(term));
}

async function discover(root, input) {
  const absolute = path.join(root, input);
  if ((await stat(absolute)).isDirectory()) {
    const entries = await readdir(absolute, { withFileTypes: true });
    return (await Promise.all(entries.filter((entry) => !entry.isSymbolicLink())
      .map((entry) => discover(root, path.posix.join(input, entry.name))))).flat();
  }
  return /\.(?:js|mjs|ts|tsx|jsx)$/.test(input) && !input.endsWith(".d.ts") &&
    !input.endsWith("retrievalBenchmark.mjs") ? [input] : [];
}

function hashTerm(term) {
  let hash = 2166136261;
  for (const letter of term) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function unit(vector) {
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return norm ? Float64Array.from(vector, (value) => value / norm) : vector;
}

function cosine(a, b) {
  return a.reduce((sum, value, index) => sum + value * b[index], 0);
}

function rank(scores) {
  return [...scores].filter(([, score]) => score > 0)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([file]) => file);
}

function measure(results, queries) {
  let recall = 0;
  let reciprocal = 0;
  for (let index = 0; index < queries.length; index++) {
    const expected = queries[index][1];
    const hits = results[index].slice(0, topK);
    recall += hits.filter((item) => expected.includes(item)).length / expected.length;
    const first = hits.findIndex((item) => expected.includes(item));
    if (first !== -1) reciprocal += 1 / (first + 1);
  }
  return { recall: recall / queries.length, mrr: reciprocal / queries.length };
}

async function evaluate({ root, paths, queries }, suppliedVectors) {
  const files = [...new Set((await Promise.all(paths.map((input) => discover(root, input)))).flat())].sort();
  const corpus = await Promise.all(files.map(async (filePath) => {
    const text = await readFile(path.join(root, filePath), "utf8");
    const terms = tokenize(filePath + " " + text);
    const counts = new Map();
    for (const term of terms) counts.set(term, 1 + (counts.get(term) ?? 0));
    const imports = text.match(/(?:from\s+|import\s+|require\(\s*)["']\.{1,2}\/[^"']+["']/g) ?? [];
    return { filePath, imports, terms, counts };
  }));
  const graph = new DependencyGraph();
  graph.updateProjectFiles(corpus);
  const frequencies = new Map();
  for (const { counts } of corpus) for (const term of counts.keys()) frequencies.set(term, 1 + (frequencies.get(term) ?? 0));
  const idf = (term) => Math.log(1 + (corpus.length - (frequencies.get(term) ?? 0) + 0.5) / ((frequencies.get(term) ?? 0) + 0.5));
  const averageLength = corpus.reduce((sum, item) => sum + item.terms.length, 0) / corpus.length;

  // Offline vector baseline. A query term borrows signals from nearby terms in this corpus.
  const context = new Map();
  function addTerm(vector, term, weight) {
    const hash = hashTerm(term);
    vector[hash % dimensions] += (hash & 256 ? 1 : -1) * weight;
  }
  const vectors = new Map();
  for (const { filePath, terms, counts } of corpus) {
    const dense = new Float64Array(dimensions);
    for (const [term, count] of counts) addTerm(dense, term, Math.log1p(count) * idf(term));
    vectors.set(filePath, unit(dense));
    for (let index = 0; index < terms.length; index++) {
      const term = terms[index];
      let nearby = context.get(term);
      if (!nearby) context.set(term, nearby = new Float32Array(dimensions));
      for (const offset of [-2, -1, 1, 2]) {
        const neighbor = terms[index + offset];
        if (neighbor && neighbor !== term) addTerm(nearby, neighbor, 1 / Math.abs(offset));
      }
    }
  }

  const lexical = [];
  const linked = [];
  const vector = [];
  const combined = [];
  for (const [query] of queries) {
    const terms = tokenize(query);
    const lexicalScores = new Map(corpus.map(({ filePath, counts, terms: document }) => [
      filePath, terms.reduce((score, term) => {
        const tf = counts.get(term) ?? 0;
        return score + idf(term) * 2.2 * tf / (tf + 1.2 * (0.25 + 0.75 * document.length / averageLength));
      }, 0)
    ]));
    const first = rank(lexicalScores);
    const graphScores = new Map(lexicalScores);
    for (const [position, source] of first.slice(0, 3).entries()) {
      for (const dependency of graph.getDependencies(source, 2)) {
        graphScores.set(dependency.filePath, (graphScores.get(dependency.filePath) ?? 0) +
          (lexicalScores.get(source) ?? 0) * 0.2 / (1 + position + dependency.hop));
      }
    }

    let denseQuery;
    let documentVectors = vectors;
    if (suppliedVectors) {
      const queryVector = suppliedVectors.queries?.[query];
      if (!Array.isArray(queryVector) || !queryVector.length || !queryVector.every(Number.isFinite)) {
        throw new Error(`Missing or invalid supplied embedding for query: ${query}`);
      }
      denseQuery = unit(queryVector);
      documentVectors = new Map(files.map((file) => {
        const embedding = suppliedVectors.files?.[file];
        if (!Array.isArray(embedding) || embedding.length !== queryVector.length || !embedding.every(Number.isFinite)) {
          throw new Error(`Missing or invalid supplied embedding for: ${file}`);
        }
        return [file, unit(embedding)];
      }));
    } else {
      const queryVector = new Float64Array(dimensions);
      for (const term of terms) {
        addTerm(queryVector, term, 2 * idf(term));
        const nearby = context.get(term);
        if (nearby) unit(nearby).forEach((value, index) => { queryVector[index] += value * idf(term); });
      }
      denseQuery = unit(queryVector);
    }

    const second = rank(graphScores);
    const third = rank(new Map([...documentVectors].map(([file, embedding]) => [file, cosine(denseQuery, embedding)])));
    const fusion = new Map();
    for (const order of [second, third]) order.forEach((file, index) => fusion.set(file, (fusion.get(file) ?? 0) + 1 / (10 + index)));
    lexical.push(first);
    linked.push(second);
    vector.push(third);
    combined.push(rank(fusion));
  }
  return {
    documents: corpus.length, queries: queries.length,
    lexical: measure(lexical, queries), lexicalGraph: measure(linked, queries),
    vector: measure(vector, queries), hybrid: measure(combined, queries)
  };
}

const manifest = process.argv[2] ? JSON.parse(await readFile(process.argv[2], "utf8")) : undefined;
const results = {};
for (const corpus of cases) {
  if (manifest && !manifest[corpus.name]) throw new Error(`Manifest has no embeddings for ${corpus.name}`);
  results[corpus.name] = await evaluate(corpus, manifest?.[corpus.name]);
}
console.log(JSON.stringify({ topK, vectorMode: manifest ? "supplied embeddings" : "offline hashed co-occurrence", results }, null, 2));
