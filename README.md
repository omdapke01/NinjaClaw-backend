# NinjaClaw

NinjaClaw is a local-first browser IDE starter with a React frontend and an Express/WebSocket backend.

## What runs now

- JWT-based register/login flow
- Project creation and deletion
- File explorer and file CRUD
- Monaco editor with syntax highlighting
- WebSocket project refresh events
- Terminal and file execution for trusted local use
- Gemini chat, project Style DNA, and AI diff review
- Manual JavaScript and TypeScript diff verification with a local Docker image

## Structure

- `frontend`: React + Vite + Monaco browser UI
- `backend`: Express API, JWT auth, Socket.IO, and MongoDB project storage

## Run locally

1. Install dependencies:

```powershell
cd d:\Projects\NinjaClaw
npm.cmd install
```

2. Start MongoDB, copy `backend/.env.example` to `backend/.env`, and set the local connection details. Configure a workspace Gemini key or use the local `GEMINI_API_KEY` fallback.

3. Start both apps:

```powershell
npm.cmd run dev
```

4. Open:

- Frontend: `http://localhost:5173`
- Backend health: `http://localhost:4000/api/health`

## Verify AI diffs

Build the trusted checker image locally:

```sh
docker build -t ninjaclaw-verifier:local backend/verifier
```

Set `DIFF_VERIFIER_IMAGE=ninjaclaw-verifier:local` in `backend/.env` and restart the backend. Open a saved JavaScript or TypeScript file, ask Gemini for an edit, then choose **Review Diff** and **Verify Diff**. The review shows whether the check passed, failed, or was unavailable. Accepting a diff is a separate action. A changed saved revision requires a fresh proposal.

The checker receives a temporary snapshot with a 4 MiB and 1,500-file limit. It runs without a network, project dependency installation, or host workspace mounts. TypeScript uses the nearest project configuration when present. Projects that depend on installed packages may report unresolved imports. Unconfigured or inaccessible Docker returns **Unavailable**.

`POST /api/ai/verify-diff` and `POST /api/ai/apply-diff` accept the authenticated `projectId`, `filePath`, `baseRevision`, and Search/Replace `patch`. The chat response supplies the target revision when the editor content matches a saved file.

## Workspace access and model routing

Each account owns one workspace. A collaborator can find their account ID in **Workspace settings** and share it with the workspace owner to receive access. Editors can edit workspace files and use AI. Viewers can read shared projects. Only the owner can manage members, the workspace Gemini key, and audit history.

Enable encrypted credential storage by setting `WORKSPACE_KEY_ENCRYPTION_KEY` to a persistent 32-byte hexadecimal key supplied by your deployment secret store. Then save or rotate the Gemini credential in **Workspace settings**. Keep the encryption key available across restarts. Production requires a strong `JWT_SECRET`, an explicit list of browser origins for Socket.IO, and a Gemini key for each workspace using AI. The shared `GEMINI_API_KEY` fallback is for local development.

`GEMINI_MODEL`, `GEMINI_COMPLETION_MODEL`, and `GEMINI_MULTI_FILE_MODEL` control routing. Workspace AI limits cover per-minute requests, estimated tokens, and active requests across server instances. The token budget reserves input bytes plus the output cap. It is a conservative application limit, separate from provider billing. Audit events include actor, operation, model, and applied file revisions. The audit store excludes credentials, prompts, diagnostics, and file contents.

## Review multi-file changes

Open **Multi-file changes** from the AI panel, select two to five saved files, and describe the change. Review the proposed edits in Monaco and choose which files to include. **Verify selected** checks that set in one temporary snapshot. **Apply selected** checks each file revision and writes the set and its audit event in one MongoDB transaction. Configure a MongoDB replica set and rebuild the verifier image for this flow.

## Run saved programs in isolated containers

On the runner host, build the JavaScript image. The optional toolchain image adds Python 3, Java 17, and C++17.

```sh
docker build -t ninjaclaw-runner:local backend/runner/image
docker build --target toolchains -t ninjaclaw-runner-toolchains:local backend/runner/image
```

Set the same random `RUNNER_SERVICE_TOKEN` of at least 32 characters on the API and runner. Set `RUNNER_IMAGE=ninjaclaw-runner:local` for the runner and, if built, `RUNNER_TOOLCHAIN_IMAGE=ninjaclaw-runner-toolchains:local`. Run `npm run runner` in the repository root. It uses process environment or the root `.env` file and listens at `127.0.0.1:4100` by default. Set `RUNNER_SERVICE_URL=http://127.0.0.1:4100` in `backend/.env` and restart the API. For a remote runner, use an internal HTTPS endpoint with a trusted certificate. Keep Docker access on the runner host.

**Run** saves the current file and checks its revision before submitting a MongoDB snapshot. Use the console to see output, enter input, or stop an active program. The `run <file>` console command uses the same runner. Editors and owners can run saved files. Active sessions belong to the account that started them. A missing runner or toolchain returns an error. The API does not execute project code on its host.

Each run has no external network access and uses an ephemeral workspace with limits on CPU, memory, processes, disk, output, and time. It receives saved source within the snapshot limit and excludes known secret files. Images do not install project dependencies. C++ builds the selected source file. Java uses the class named by the selected source file. The runner uses MongoDB snapshot reads, which require a replica set.

Authenticated runner `/metrics` reports queue and startup time totals, completions, failures, cancellations, and timeouts.

### Run across multiple runner instances

Set both `RUNNER_REDIS_URL` and `RUNNER_SNAPSHOT_BUCKET` on the runner services to enable the BullMQ queue. Use the same Redis database across runners and enable Redis persistence. Use a private, version-enabled S3 bucket and the runner's AWS role or standard AWS credential configuration. For an S3-compatible provider, also set `RUNNER_S3_ENDPOINT`. Configure expiry for objects and noncurrent versions under `ninjaclaw-runs/`. Workers verify the snapshot digest and read the submitted object version on retry.

At least one instance needs a Docker worker and the images for the languages you enable. Set `RUNNER_WORKER_ENABLED=false` on HTTP-only instances. Recent output and status live in Redis, so any runner API instance can serve polling and cancellation. Leave both Redis and S3 settings unset for single-instance local mode with ephemeral jobs.

### Measure retrieval before adding vector storage

Run `npm run benchmark:retrieval` after installing dependencies. It compares BM25 lexical ranking, lexical ranking with two-hop dependency expansion, dense-vector ranking, and rank fusion on nine labeled queries over NinjaClaw, Express, and BullMQ source. The default vector baseline learns term co-occurrence offline. The benchmark prints Recall@3 and MRR@3 without sending source to an external service. To compare model embeddings, run `npm run benchmark:retrieval -- embeddings.json` with a manifest keyed by corpus name, then by `files` and `queries`. Use the benchmark's relative file paths and exact query strings as keys and numeric vectors as values.

The offline run improved NinjaClaw Recall@3 from 50% with lexical search to 67% with lexical plus graph. Adding the vector baseline produced the same 67% and reduced recall on the Express sample. This small benchmark supports keeping the existing retrieval stack while collecting a larger evaluation set with model embeddings. It does not enable vector storage or change the production prompt pipeline.

Run `npm test --workspace backend` and `npm run typecheck --workspace frontend` for local checks. CI exercises the Docker runner, Docker verifier, MongoDB replica set, and recovery through Redis and a version-aware S3 test endpoint. Set `STAGE6_TEST_S3_ENDPOINT` to exercise the recovery test against a real S3-compatible test service.

