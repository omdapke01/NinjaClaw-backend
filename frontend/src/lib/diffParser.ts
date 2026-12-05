import { applyDiffHunks, extractDiffHunks as parseHunks } from "../../../backend/intelligence/diffEngine.js";

export const extractDiffHunks = (text: string) => parseHunks(text).hunks;

export function parseAiDiffResponse(originalContent: string, aiReply: string) {
  const hunks = extractDiffHunks(aiReply);
  if (!hunks.length) return { ok: false as const, error: "No valid single-file diff hunks found." };
  return { ...applyDiffHunks(originalContent, hunks), hunkCount: hunks.length };
}
