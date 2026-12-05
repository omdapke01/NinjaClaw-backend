export type DiffHunk = { search: string; replace: string; raw: string };
export function extractDiffHunks(text?: string): { hasDiff: boolean; hunks: DiffHunk[] };
export function applyDiffHunks(content: string, hunks: DiffHunk[]):
  | { ok: true; patchedContent: string; stats: { added: number; removed: number } }
  | { ok: false; error: string };
