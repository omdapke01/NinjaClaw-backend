# 🥷 NinjaClaw

<p align="center">
  <img alt="React 18" src="https://img.shields.io/badge/React-18-0A6477?style=for-the-badge&logo=react&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white">
  <img alt="JavaScript ES modules" src="https://img.shields.io/badge/JavaScript-ESM-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white">
  <img alt="Monaco Editor" src="https://img.shields.io/badge/Monaco%20Editor-005BA4?style=for-the-badge">
  <img alt="Tailwind CSS 3" src="https://img.shields.io/badge/Tailwind%20CSS-3-0E7490?style=for-the-badge&logo=tailwindcss&logoColor=white">
  <img alt="PostCSS and Autoprefixer" src="https://img.shields.io/badge/PostCSS%20%2F%20Autoprefixer-BC3021?style=for-the-badge&logo=postcss&logoColor=white">
  <img alt="Framer Motion" src="https://img.shields.io/badge/Framer%20Motion-6D28D9?style=for-the-badge&logo=framer&logoColor=white">
  <img alt="Lucide" src="https://img.shields.io/badge/Lucide-9F4232?style=for-the-badge&logo=lucide&logoColor=white">
</p>
<p align="center">
  <img alt="Node.js 22" src="https://img.shields.io/badge/Node.js-22-3C873A?style=for-the-badge&logo=nodedotjs&logoColor=white">
  <img alt="Express 5" src="https://img.shields.io/badge/Express-5-303846?style=for-the-badge&logo=express&logoColor=white">
  <img alt="Socket.IO" src="https://img.shields.io/badge/Socket.IO-303846?style=for-the-badge&logo=socketdotio&logoColor=white">
  <img alt="MongoDB" src="https://img.shields.io/badge/MongoDB-116438?style=for-the-badge&logo=mongodb&logoColor=white">
  <img alt="Redis and ioredis" src="https://img.shields.io/badge/Redis%20%2F%20ioredis-A52A2A?style=for-the-badge&logo=redis&logoColor=white">
  <img alt="BullMQ" src="https://img.shields.io/badge/BullMQ-A52A2A?style=for-the-badge">
  <img alt="S3 and AWS SDK" src="https://img.shields.io/badge/S3%20%2F%20AWS%20SDK-376527?style=for-the-badge&logo=amazons3&logoColor=white">
  <img alt="Gemini API" src="https://img.shields.io/badge/Gemini%20API-4356B1?style=for-the-badge&logo=googlegemini&logoColor=white">
  <img alt="Tree-sitter and WebAssembly" src="https://img.shields.io/badge/Tree--sitter%20%2F%20WASM-6245A6?style=for-the-badge&logo=webassembly&logoColor=white">
</p>
<p align="center">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-1766B3?style=for-the-badge&logo=docker&logoColor=white">
  <img alt="Python 3" src="https://img.shields.io/badge/Python-3-306998?style=for-the-badge&logo=python&logoColor=white">
  <img alt="OpenJDK 17" src="https://img.shields.io/badge/OpenJDK-17-B64717?style=for-the-badge&logo=openjdk&logoColor=white">
  <img alt="C++17 and GCC" src="https://img.shields.io/badge/C%2B%2B17%20%2F%20GCC-24568C?style=for-the-badge&logo=cplusplus&logoColor=white">
  <img alt="JWT and bcryptjs" src="https://img.shields.io/badge/JWT%20%2F%20bcryptjs-514074?style=for-the-badge">
  <img alt="AES-256-GCM and SHA-256" src="https://img.shields.io/badge/AES--256--GCM%20%2F%20SHA--256-514074?style=for-the-badge">
  <img alt="npm workspaces" src="https://img.shields.io/badge/npm%20Workspaces-CB3837?style=for-the-badge&logo=npm&logoColor=white">
  <a href="https://github.com/omdapke01/NinjaClaw-backend/actions/workflows/ci.yml"><img alt="GitHub Actions CI" src="https://img.shields.io/badge/GitHub%20Actions-2058A7?style=for-the-badge&logo=githubactions&logoColor=white"></a>
  <img alt="Vercel frontend demo" src="https://img.shields.io/badge/Vercel-Demo-303846?style=for-the-badge&logo=vercel&logoColor=white">
</p>
<p align="center">
  <img alt="Node worker threads" src="https://img.shields.io/badge/Node%20Worker%20Threads-3C873A?style=for-the-badge">
  <img alt="Node test runner" src="https://img.shields.io/badge/Node%20Test%20Runner-3C873A?style=for-the-badge">
  <img alt="Helmet, CORS, and Express rate limiting" src="https://img.shields.io/badge/Helmet%20%2F%20CORS%20%2F%20Rate%20Limit-514074?style=for-the-badge">
  <img alt="dotenv and UUID" src="https://img.shields.io/badge/dotenv%20%2F%20UUID-514074?style=for-the-badge">
  <img alt="Concurrently" src="https://img.shields.io/badge/Concurrently-303846?style=for-the-badge">
</p>

> A browser IDE for editing, running, and reviewing code with a team. NinjaClaw uses Tree-sitter to build project context, Gemini to propose changes, and separate Docker containers to verify diffs and run saved programs.

## Table of contents

- [Overview and architecture](#overview-and-architecture)
- [Technology details](#technology-details)
- [Quick start](#quick-start)
- [AI and workspace access](#ai-and-workspace-access)
- [Diff review and verification](#diff-review-and-verification)
- [Sandboxed runs](#sandboxed-runs)
- [Durable runner mode](#durable-runner-mode)
- [Testing and retrieval benchmark](#testing-and-retrieval-benchmark)
- [Troubleshooting](#troubleshooting)

## Overview and architecture

| Feature | How it works |
| --- | --- |
| **Editor and projects** | Monaco edits project files stored in MongoDB. Socket.IO delivers project and indexing updates. |
| **Repository-aware AI** | Node worker threads parse JavaScript, TypeScript, Python, Java, and C++ with Tree-sitter WASM. File hashes support incremental indexing. The AI prompt uses project-scoped dependencies, code examples, and redacted source. |
| **Change review** | Gemini proposes Search/Replace diffs. Monaco previews the changes. AI apply operations check file revisions, and multi-file apply uses one MongoDB transaction. |
| **Workspace controls** | Owners manage members and encrypted Gemini credentials. Editors can change files, use AI, and run programs. Viewers can read shared projects. AI requests have per-workspace limits, and important actions are recorded in an audit log. |
| **Program execution** | The API reads a saved MongoDB snapshot and sends it to a dedicated runner. The runner starts an ephemeral Docker container and exposes output, input, and cancellation to the IDE. |
| **Durable scheduling** | Optional Redis and BullMQ persist runner state and queue jobs. An S3 bucket holds versioned snapshots for retries. |

```mermaid
flowchart LR
    UI["Browser IDE"] --> API["Express API and Socket.IO"]
    API --> DB["MongoDB replica set"]
    API --> AST["Tree-sitter workers"]
    API --> AI["Gemini API"]
    API --> CHECK["Docker diff verifier"]
    API --> RUN["Runner service"]
    RUN --> BOX["Isolated runtime containers"]
    RUN -. durable mode .-> QUEUE["Redis and BullMQ"]
    RUN -. durable mode .-> SNAP["S3 snapshots"]
```

| Directory | Responsibility |
| --- | --- |
| [`frontend/`](frontend/) | React IDE, editor, explorer, AI chat, workspace settings, and change review |
| [`backend/intelligence/`](backend/intelligence/) | AST indexing, dependency graphs, prompt assembly, diff handling, and the retrieval benchmark |
| [`backend/security/`](backend/security/) | Workspace roles, encrypted credential storage, AI budgets, and audit events |
| [`backend/runner/`](backend/runner/) | Runner service, Docker runtime images, scheduling, and snapshot storage |
| [`backend/verifier/`](backend/verifier/) | Separate Docker image for JavaScript syntax and TypeScript checks |
| [`backend/test/`](backend/test/) | Node unit and integration tests |

## Technology details

| Layer | Technologies |
| --- | --- |
| Browser | React and ReactDOM, TypeScript, Vite with its React plugin, Monaco Editor with its React wrapper, Tailwind CSS, PostCSS, Autoprefixer, Framer Motion, Lucide React, and Socket.IO Client |
| API and security | Node.js, Express, Socket.IO, MongoDB Node driver, JWT via jsonwebtoken, bcryptjs, Helmet, CORS, express-rate-limit, dotenv, UUID, AES-256-GCM, and SHA-256 |
| AI and execution | Gemini API, Web Tree-sitter, Tree-sitter WASM grammars, Node worker threads, Docker, Node.js, Python 3, OpenJDK 17, and GCC for C++17 |
| Durable runner | Redis via ioredis, BullMQ, and S3-compatible object storage via the AWS SDK for JavaScript |
| Development and delivery | npm workspaces, concurrently, TypeScript compiler, Node test runner, GitHub Actions, and Vercel frontend demo configuration |

## Quick start

Use Node.js 22 and npm. Use MongoDB in replica-set mode to enable **Run** and multi-file apply. Docker is required for isolated program execution and diff verification. The editor and file CRUD can start with MongoDB alone.

Install workspace dependencies.

```sh
npm ci
```

If you use Docker for local MongoDB, start a loopback-only replica set.

```sh
docker run -d --name ninjaclaw-mongo -p 127.0.0.1:27017:27017 mongo:7 --replSet rs0 --bind_ip_all
docker exec ninjaclaw-mongo mongosh --quiet --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"localhost:27017"}]})'
```

Copy [`backend/.env.example`](backend/.env.example) to `backend/.env`. Set `MONGODB_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true` for that replica set and replace the example JWT secret. Remove the example Gemini key value if you plan to use a workspace key or start without AI.

Start the backend and frontend in separate terminals. These commands work across shells with npm configured.

```sh
npm run dev --workspace backend
npm run dev --workspace frontend
```

Open the [IDE](http://localhost:5173) and check the [API health endpoint](http://localhost:4000/api/health). Vite proxies `/api` and `/socket.io` to the backend during development.

## AI and workspace access

Each account owns a workspace. A collaborator shares the account ID shown in **Workspace settings**. The owner uses that ID to grant **Editor** or **Viewer** access.

To store workspace Gemini keys, set `WORKSPACE_KEY_ENCRYPTION_KEY` on the API to a persistent secret with 64 hexadecimal characters. Owners can save, rotate, or remove their workspace key in **Workspace settings** and inspect recent audit events there. Audit records contain operational metadata and applied revisions.

For local development, the API can also use `GEMINI_API_KEY`. In production, configure each workspace's Gemini key, a strong `JWT_SECRET`, and explicit browser origins in `CORS_ALLOWED_ORIGINS`. Use `GEMINI_MODEL`, `GEMINI_COMPLETION_MODEL`, and `GEMINI_MULTI_FILE_MODEL` to configure model routing.

## Diff review and verification

1. Save a file and ask Gemini for an edit.
2. Select **Review Diff** to inspect the patch in Monaco.
3. Select **Verify Diff** to check JavaScript syntax or TypeScript types. The result is **Passed**, **Failed**, or **Unavailable**.
4. Select **Accept Changes** to apply the patch. A stale base revision requires a fresh proposal.

For a multi-file proposal, use **Multi-file changes**, select two to five files, and review the resulting set. The server verifies selected files together and applies the selected set in one transaction. This requires a MongoDB replica set.

To enable verification, build the checker image and set `DIFF_VERIFIER_IMAGE=ninjaclaw-verifier:local` in `backend/.env`.

```sh
docker build -t ninjaclaw-verifier:local backend/verifier
```

Verification takes a temporary snapshot of up to 4 MiB and 1,500 files. The container has no external network access and does not install project dependencies. A TypeScript project that depends on installed packages may report unresolved imports.

## Sandboxed runs

Build the JavaScript runner image. The optional toolchain image adds the Python, Java, and C++ runtimes.

```sh
docker build -t ninjaclaw-runner:local backend/runner/image
docker build --target toolchains -t ninjaclaw-runner-toolchains:local backend/runner/image
```

Set the following for the API and runner. The runner reads its process environment or a root `.env` when you start it from the repository root.

| Configuration | Location |
| --- | --- |
| `RUNNER_SERVICE_TOKEN` | Same random token of at least 32 characters on both services |
| `RUNNER_SERVICE_URL=http://127.0.0.1:4100` | `backend/.env` for the API. Use internal HTTPS for a remote runner. |
| `RUNNER_IMAGE=ninjaclaw-runner:local` | Runner environment |
| `RUNNER_TOOLCHAIN_IMAGE=ninjaclaw-runner-toolchains:local` | Runner environment when the optional image is built |

Start the service with `npm run runner`. In the IDE, select **Run** or enter `run <file>` in the console. Use the console to view output, supply input, or stop a program. Sessions belong to the account that started them.

The container runs a saved snapshot with networking disabled and limits on CPU, memory, process count, disk, output, and time. C++ builds the selected source file. Java uses the class named by the selected source file.

## Durable runner mode

Set both `RUNNER_REDIS_URL` and `RUNNER_SNAPSHOT_BUCKET` on runner services. Use a shared Redis database with persistence enabled and a private, version-enabled S3 bucket. Supply the runner's AWS role or standard AWS credentials. For S3-compatible storage, set `RUNNER_S3_ENDPOINT` and configure object and noncurrent-version expiry for `ninjaclaw-runs/`.

At least one instance must run a Docker worker. Set `RUNNER_WORKER_ENABLED=false` for HTTP-only instances. Workers verify the snapshot digest and read the submitted object version when retrying. Authenticated `/metrics` reports queue and startup time totals, completions, failures, cancellations, and timeouts. With both durable settings unset, the single runner keeps jobs and results in memory.

## Testing and retrieval benchmark

```sh
npm test --workspace backend
npm run typecheck --workspace frontend
npm run build --workspace frontend
npm run benchmark:retrieval
```

[GitHub Actions](.github/workflows/ci.yml) exercises the Docker verifier, all four runner runtimes, MongoDB replica-set flows, and Redis worker recovery against a version-aware S3 test endpoint. Local backend tests skip service-dependent cases when their configuration is absent. Set `STAGE6_TEST_S3_ENDPOINT` to test against a real S3-compatible service.

The benchmark compares lexical, dependency-graph, offline vector, and fused rankings on nine labeled queries across NinjaClaw, Express, and BullMQ. In the NinjaClaw sample, lexical plus graph raised Recall@3 from **50%** to **67%**, and vector fusion also scored **67%**. This is a small offline evaluation. To compare model embeddings, pass a manifest with `npm run benchmark:retrieval -- embeddings.json`. Key it by corpus, then by `files` and `queries`, using relative file paths or exact query strings mapped to numeric vectors.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Editor works, but **Run** returns a service error | Check the runner URL, shared token, Docker daemon, and MongoDB replica-set status. API health can succeed while the runner is unavailable. |
| JavaScript runs, but Python, Java, or C++ fails at startup | Check that the toolchain image is built and that `RUNNER_TOOLCHAIN_IMAGE` is set on the runner service. |
| **Verify Diff** reports **Unavailable** | Check `DIFF_VERIFIER_IMAGE` and Docker access on the API host. |
| A run queues, then reports that the sandbox could not prepare the program | Check the project tree for a file and a folder at the same path. The editor can currently save this collision, and the runner cannot materialize it. |
| AI returns a configuration or provider error | Check the workspace key or local fallback, allowed model, and workspace AI budget. |
| A Vercel deployment opens the demo | The checked-in Vercel configuration builds the frontend. The public `vercel.app` hostname selects browser-only demo mode. A full deployment needs the API, runner, data services, and production routing for `/api` and `/socket.io`. |
