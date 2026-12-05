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

Enable encrypted credential storage by setting `WORKSPACE_KEY_ENCRYPTION_KEY` to a persistent 32-byte hexadecimal key supplied by your deployment secret store. Then save or rotate the Gemini credential in **Workspace settings**. Keep the encryption key available across restarts. Production requires a strong `JWT_SECRET`, an explicit list of browser origins for Socket.IO, and a Gemini key for each workspace using AI. The shared `GEMINI_API_KEY` fallback is for local development. Host Run and Terminal are disabled in production and for shared projects.

`GEMINI_MODEL`, `GEMINI_COMPLETION_MODEL`, and `GEMINI_MULTI_FILE_MODEL` control routing. Workspace AI limits cover per-minute requests, estimated tokens, and active requests across server instances. The token budget reserves input bytes plus the output cap. It is a conservative application limit, separate from provider billing. Audit events include actor, operation, model, and applied file revisions. The audit store excludes credentials, prompts, diagnostics, and file contents.

## Review multi-file changes

Open **Multi-file changes** from the AI panel, select two to five saved files, and describe the change. Review the proposed edits in Monaco and choose which files to include. **Verify selected** checks that set in one temporary snapshot. **Apply selected** checks each file revision and writes the set and its audit event in one MongoDB transaction. Configure a MongoDB replica set and rebuild the verifier image for this flow.

Run `npm test --workspace backend` and `npm run typecheck --workspace frontend` for local checks. CI exercises Docker verification and MongoDB replica-set integration.

