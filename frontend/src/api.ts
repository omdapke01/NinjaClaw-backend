import type { ChangeSetInput, DiffRequest, DiffTarget, DiffVerification, FlatFile, Project, ProposedChange, RunResult, User,
  WorkspaceAuditEvent, WorkspaceKeyStatus, WorkspaceMember, WorkspaceRole } from "./types";

const headers = (token?: string) => ({
  "Content-Type": "application/json",
  ...(token ? { Authorization: `Bearer ${token}` } : {})
});

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, options);
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload.message || "Request failed");
  }

  return payload as T;
}

export const api = {
  getWorkspaceSettings: (token: string) =>
    request<{ accountId: string; key: WorkspaceKeyStatus; members: WorkspaceMember[] }>("/api/workspace/settings", { headers: headers(token) }),
  getWorkspaceAudit: (token: string) =>
    request<{ events: WorkspaceAuditEvent[] }>("/api/workspace/audit", { headers: headers(token) }),
  setWorkspaceKey: (token: string, apiKey: string) =>
    request<WorkspaceKeyStatus>("/api/workspace/gemini-key", {
      method: "PUT", headers: headers(token), body: JSON.stringify({ apiKey })
    }),
  revokeWorkspaceKey: (token: string) =>
    request<WorkspaceKeyStatus>("/api/workspace/gemini-key", { method: "DELETE", headers: headers(token) }),
  setWorkspaceMember: (token: string, accountId: string, role: WorkspaceRole) =>
    request<{ ok: boolean }>("/api/workspace/members", {
      method: "PUT", headers: headers(token), body: JSON.stringify({ accountId, role })
    }),
  removeWorkspaceMember: (token: string, userId: string) =>
    request<{ ok: boolean }>(`/api/workspace/members/${encodeURIComponent(userId)}`, { method: "DELETE", headers: headers(token) }),
  proposeChanges: (token: string, body: { projectId: string; paths: string[]; message: string }) =>
    request<{ projectId: string; changes: ProposedChange[] }>("/api/ai/propose-changes", {
      method: "POST", headers: headers(token), body: JSON.stringify(body)
    }),
  verifyChanges: (token: string, body: ChangeSetInput) =>
    request<Pick<DiffVerification, "status" | "diagnostics">>("/api/ai/verify-changes", {
      method: "POST", headers: headers(token), body: JSON.stringify(body)
    }),
  applyChanges: (token: string, body: ChangeSetInput) =>
    request<{ ok: boolean }>("/api/ai/apply-changes", {
      method: "POST", headers: headers(token), body: JSON.stringify(body)
    }),
  register: (body: { name: string; email: string; password: string }) =>
    request<{ token: string; user: User }>("/api/auth/register", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body)
    }),
  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: User }>("/api/auth/login", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body)
    }),
  getProjects: (token: string) =>
    request<{ projects: Project[] }>("/api/projects", {
      headers: headers(token)
    }),
  createProject: (token: string, body: { name: string; description: string }) =>
    request<{ projects: Project[] }>("/api/projects", {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify(body)
    }),
  deleteProject: (token: string, projectId: string) =>
    request<{ projects: Project[] }>(`/api/projects/${projectId}`, {
      method: "DELETE",
      headers: headers(token)
    }),
  getProjectFiles: (token: string, projectId: string) =>
    request<{ files: FlatFile[] }>(`/api/projects/${projectId}/files`, {
      headers: headers(token)
    }),
  getFileContent: (token: string, projectId: string, filePath: string) =>
    request<{ content: string; revision: string }>(`/api/projects/${projectId}/files/content?path=${encodeURIComponent(filePath)}`, {
      headers: headers(token)
    }),
  saveFile: (token: string, projectId: string, body: { path: string; content: string }) =>
    request<{ ok: boolean; revision: string }>(`/api/projects/${projectId}/files`, {
      method: "PUT",
      headers: headers(token),
      body: JSON.stringify(body)
    }),
  createFile: (token: string, projectId: string, body: { path: string; content: string }) =>
    request<{ ok: boolean }>(`/api/projects/${projectId}/files`, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify(body)
    }),
  createFolder: (token: string, projectId: string, body: { path: string }) =>
    request<{ ok: boolean }>(`/api/projects/${projectId}/folders`, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify(body)
    }),
  renameEntry: (token: string, projectId: string, body: { oldPath: string; newPath: string; type: "file" | "folder" }) =>
    request<{ ok: boolean; path: string }>(`/api/projects/${projectId}/entries/rename`, {
      method: "PATCH",
      headers: headers(token),
      body: JSON.stringify(body)
    }),
  deleteEntry: (token: string, projectId: string, body: { path: string; type: "file" | "folder" }) =>
    request<{ ok: boolean }>(`/api/projects/${projectId}/entries/delete`, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify(body)
    }),
  runFile: (token: string, projectId: string, body: { path: string; expectedRevision?: string }) =>
    request<RunResult & { ranAt: string }>(`/api/projects/${projectId}/run`, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify(body)
    }),
  runStatus: (token: string, projectId: string, sessionId: string, cursor: number, signal: AbortSignal) =>
    request<RunResult>(`/api/projects/${projectId}/run/${encodeURIComponent(sessionId)}?cursor=${cursor}`, {
      headers: headers(token), signal, cache: "no-store"
    }),
  terminalCommand: (token: string, projectId: string, body: { command: string }) =>
    request<{ ok: boolean; output: string; openedFile: string | null; executedAt: string; sessionId?: string; cursor?: number }>(`/api/projects/${projectId}/terminal`, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify(body)
    }),
  terminalInput: (token: string, projectId: string, body: { sessionId: string; input: string; cursor?: number }) =>
    request<{ ok: boolean; output: string; status: string; code: number | null }>(`/api/projects/${projectId}/terminal/input`, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify(body)
    }),
  stopRunSession: (token: string, projectId: string, body: { sessionId: string; cursor?: number }) =>
    request<{ ok: boolean; output: string; status: string }>(`/api/projects/${projectId}/terminal/stop`, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify(body)
    }),
  aiChat: (
    token: string,
    body: {
      message: string;
      projectId?: string;
      activeFilePath?: string;
      activeFileContent?: string;
      language?: string;
      intent?: string;
    },
    signal?: AbortSignal
  ) =>
    request<{ ok: boolean; reply: string; model: string; diffTarget: DiffTarget | null }>("/api/ai/chat", {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify(body),
      signal
    }),
  verifyDiff: (token: string, body: DiffRequest) =>
    request<DiffVerification>("/api/ai/verify-diff", { method: "POST", headers: headers(token), body: JSON.stringify(body) }),
  applyDiff: (token: string, body: DiffRequest) =>
    request<{ content: string }>("/api/ai/apply-diff", { method: "POST", headers: headers(token), body: JSON.stringify(body) }),
  aiSuggest: (
    token: string,
    body: {
      projectId?: string;
      activeFilePath?: string;
      activeFileContent?: string;
      language?: string;
      prefix?: string;
      suffix?: string;
      lineNumber?: number;
      column?: number;
    },
    signal?: AbortSignal
  ) =>
    request<{ ok: boolean; suggestion: string; model: string }>("/api/ai/suggest", {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify(body),
      signal
    }),
  getStyleProfile: (token: string, projectId: string) =>
    request<{ profile: import("./types").StyleProfile }>(`/api/projects/${projectId}/style-profile`, {
      headers: headers(token)
    }),
  updateStyleOverrides: (token: string, projectId: string, overrides: Record<string, any>) =>
    request<{ profile: import("./types").StyleProfile }>(`/api/projects/${projectId}/style-profile/overrides`, {
      method: "PATCH",
      headers: headers(token),
      body: JSON.stringify({ overrides })
    }),
  reindexStyle: (token: string, projectId: string) =>
    request<{ ok: boolean; message: string; status: string }>(`/api/projects/${projectId}/style-profile/reindex`, {
      method: "POST",
      headers: headers(token)
    })
};
