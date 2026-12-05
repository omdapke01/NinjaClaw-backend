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

2. Start MongoDB, copy `backend/.env.example` to `backend/.env`, and set the local credentials and connection details. Gemini requires `GEMINI_API_KEY`.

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

Run `npm test --workspace backend` and `npm run typecheck --workspace frontend` for the local checks. The Docker and MongoDB integration tests run in CI. The separate IDE Run and Terminal paths still require a trusted local environment.

