export type LanguageOption = "javascript" | "python" | "cpp" | "java";

export type FileNode = {
  id: string;
  name: string;
  path: string;
  type: "file" | "folder";
  children?: FileNode[];
};

export type FlatFile = {
  name: string;
  path: string;
  type?: "file" | "folder";
};

export type Project = {
  id: string;
  name: string;
  description?: string;
  createdAt?: string;
  workspaceRole?: "owner" | WorkspaceRole;
};

export type WorkspaceRole = "editor" | "viewer";
export type WorkspaceMember = { userId: string; email: string; role: WorkspaceRole };
export type WorkspaceKeyStatus = { configured: boolean; updatedAt: string | null; vaultAvailable: boolean };
export type WorkspaceAuditEvent = {
  _id: string; actorId?: string; action: string; model?: string; status?: string; createdAt: string;
  files?: Array<{ fileId: string; from: string; to: string }>;
};

export type User = {
  id: string;
  name: string;
  email: string;
};

export type ChatMessage = {
  id: string;
  role: "assistant" | "user";
  content: string;
  diffTarget?: DiffTarget | null;
  diffBaseContent?: string;
};

export type DiffTarget = { projectId: string; filePath: string; baseRevision: string };
export type DiffRequest = DiffTarget & { patch: string };
export type ChangeSetInput = { projectId: string; changes: Array<Omit<DiffRequest, "projectId">> };
export type ProposedChange = Omit<DiffRequest, "projectId"> & {
  originalContent: string; proposedContent: string; stats: { added: number; removed: number };
};
export type DiffVerification = DiffTarget & {
  status: "passed" | "failed" | "unavailable";
  diagnostics: string;
  patchHash: string;
};

export type AiAction = "explain" | "fix" | "continue" | "generate";

export type EditorCursorContext = {
  lineNumber: number;
  column: number;
  prefix: string;
  suffix: string;
};

export type InlineSuggestion = {
  text: string;
  lineNumber: number;
  column: number;
  language: LanguageOption;
};

export type CodeApplyAction = "replace" | "append" | "new-file";

export type ConsoleTab = "terminal" | "output";

export type RunResult = {
  ok: boolean;
  code: number | null;
  output: string;
  runtime: string;
  status: string;
  sessionId: string | null;
  cursor?: number;
  snapshotId?: string;
};

export type StyleProfile = {
  status: "idle" | "indexing" | "ready" | "failed";
  updatedAt?: string | null;
  conventions?: {
    oopAndPatterns?: Record<string, any>;
    errorHandling?: Record<string, any>;
    edgeCasesAndGuards?: Record<string, any>;
    namingAndTypes?: Record<string, any>;
  };
  effectiveConventions?: Record<string, any>;
  exemplars?: Array<{
    category: string;
    symbolPath: string;
    filePath: string;
    code?: string;
  }>;
  userOverrides?: Record<string, any>;
};
