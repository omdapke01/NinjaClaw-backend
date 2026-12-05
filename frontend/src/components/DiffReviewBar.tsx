import { Check, Columns, GitCompare, Split, X } from "lucide-react";
import type { DiffVerification } from "../types";

type DiffReviewBarProps = {
  filePath: string;
  stats: {
    added: number;
    removed: number;
  };
  hunkCount: number;
  sideBySide: boolean;
  verification?: DiffVerification;
  error?: string;
  pending?: "verify" | "apply";
  onVerify: () => void;
  onToggleSideBySide: () => void;
  onAccept: () => void;
  onReject: () => void;
};

export function DiffReviewBar({
  filePath,
  stats,
  hunkCount,
  sideBySide,
  verification,
  error,
  pending,
  onVerify,
  onToggleSideBySide,
  onAccept,
  onReject
}: DiffReviewBarProps) {
  return (
    <div className="border-b border-amber-500/30 bg-amber-950/20 px-4 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 font-medium text-amber-300">
            <GitCompare className="h-4 w-4" />
            <span>AI Proposed Changes</span>
          </div>

          <span className="font-mono text-zinc-300 bg-zinc-900/80 px-2 py-0.5 rounded border border-zinc-800">
            {filePath}
          </span>

          <div className="flex items-center gap-2 font-mono text-[11px]">
            <span className="text-emerald-400 font-semibold">+{stats.added}</span>
            <span className="text-rose-400 font-semibold">-{stats.removed}</span>
            <span className="text-zinc-500">({hunkCount} hunk{hunkCount === 1 ? "" : "s"})</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button onClick={onVerify} disabled={Boolean(pending)}
            className="rounded border border-zinc-600 bg-zinc-800 px-2.5 py-1 text-zinc-100 disabled:opacity-50">
            {pending === "verify" ? "Checking…" : "Verify Diff"}
          </button>
          <button
            onClick={onToggleSideBySide}
            className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-zinc-300 transition hover:bg-zinc-700 text-[11px]"
            title={sideBySide ? "Switch to inline unified diff" : "Switch to side-by-side diff"}
          >
            {sideBySide ? <Split className="h-3.5 w-3.5 text-zinc-400" /> : <Columns className="h-3.5 w-3.5 text-zinc-400" />}
            <span>{sideBySide ? "Side-by-Side" : "Inline"}</span>
          </button>

          <button
            onClick={onReject}
            disabled={pending === "apply"}
            className="flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-rose-300 transition hover:bg-rose-500/20 text-[11px] font-medium"
          >
            <X className="h-3.5 w-3.5" />
            <span>Reject</span>
          </button>

          <button
            onClick={onAccept}
            disabled={Boolean(pending) || verification?.status === "failed"}
            className="flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/20 px-3 py-1 text-emerald-300 transition hover:bg-emerald-500/30 text-[11px] font-medium shadow-sm"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Accept Changes</span>
          </button>
        </div>
      </div>
      {error ? <p role="alert" className="mt-2 text-rose-300">{error}</p> : null}
      {verification && !error ? (
        <div role="status" className="mt-2">
          <span className={verification.status === "passed" ? "text-emerald-300" : "text-amber-300"}>
            {verification.status === "passed" ? "Passed" : verification.status === "failed" ? "Failed" : "Unavailable"}
          </span>
          <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap text-zinc-300">{verification.diagnostics}</pre>
        </div>
      ) : null}
    </div>
  );
}
