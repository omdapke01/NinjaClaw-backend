import { DiffEditor } from "@monaco-editor/react";
import { useState } from "react";
import { api } from "../api";
import type { DiffVerification, FlatFile, Project, ProposedChange } from "../types";

type Props = {
  token: string;
  project: Project;
  files: FlatFile[];
  activeFile: string;
  onApplied: () => Promise<void>;
  onClose: () => void;
};

export function ChangeSetReview({ token, project, files, activeFile, onApplied, onClose }: Props) {
  const [paths, setPaths] = useState<string[]>(activeFile ? [activeFile] : []);
  const [instruction, setInstruction] = useState("");
  const [changes, setChanges] = useState<ProposedChange[]>([]);
  const [included, setIncluded] = useState<string[]>([]);
  const [tab, setTab] = useState("");
  const [verification, setVerification] = useState<Pick<DiffVerification, "status" | "diagnostics">>();
  const [pending, setPending] = useState<"propose" | "verify" | "apply">();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const current = changes.find((change) => change.filePath === tab);
  const button = "rounded border border-ide-border px-3 py-1.5 text-sm disabled:opacity-50";

  async function run(action: NonNullable<typeof pending>, task: () => Promise<void>) {
    setPending(action);
    setError("");
    try {
      await task();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The request failed.");
    } finally {
      setPending(undefined);
    }
  }

  async function propose() {
    const proposal = await api.proposeChanges(token, { projectId: project.id, paths, message: instruction });
    setChanges(proposal.changes);
    setIncluded(proposal.changes.map(({ filePath }) => filePath));
    setTab(proposal.changes[0].filePath);
    setVerification(undefined);
  }

  function selectedChanges() {
    return {
      projectId: project.id,
      changes: changes.filter((change) => included.includes(change.filePath)).map(({ filePath, baseRevision, patch }) => ({
        filePath, baseRevision, patch
      }))
    };
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="change-set-title"
        className="flex max-h-[90vh] w-full max-w-5xl flex-col gap-3 overflow-auto rounded-xl border border-ide-border bg-ide-panel p-5 text-foreground">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="change-set-title" className="text-lg font-semibold">Multi-file changes · {project.name}</h2>
          <button className={button} disabled={pending === "apply"} onClick={onClose}>Close</button>
        </div>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        {!current ? (
          <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void run("propose", propose); }}>
            <textarea aria-label="Describe the changes" placeholder="Describe the changes" rows={3} maxLength={4000}
              disabled={Boolean(pending)} value={instruction} onChange={(event) => setInstruction(event.target.value)}
              className="w-full rounded border border-ide-border bg-ide-editor p-2 text-sm" />
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <label htmlFor="multi-file-filter">Select 2–5 files · {paths.length} selected</label>
              <input id="multi-file-filter" placeholder="Filter files" value={filter} onChange={(event) => setFilter(event.target.value)}
                className="rounded border border-ide-border bg-ide-editor px-2 py-1" />
            </div>
            <div className="max-h-44 space-y-1 overflow-auto rounded border border-ide-border p-2">
              {files.filter((file) => file.type !== "folder" && file.path.toLowerCase().includes(filter.toLowerCase())).map((file) =>
                <label key={file.path} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={paths.includes(file.path)}
                    disabled={Boolean(pending) || (!paths.includes(file.path) && paths.length === 5)}
                    onChange={({ target }) => setPaths((previous) => target.checked ? [...previous, file.path] : previous.filter((item) => item !== file.path))} />
                  <span className="break-all">{file.path}</span>
                </label>
              )}
            </div>
            <button className={button} disabled={Boolean(pending) || paths.length < 2 || !instruction.trim()}>
              {pending === "propose" ? "Generating…" : "Generate proposal"}
            </button>
          </form>
        ) : (
          <>
            <div className="flex flex-wrap gap-2" aria-label="Files in proposal">
              {changes.map(({ filePath, stats }) => (
                <div key={filePath} className="flex items-center gap-2 rounded border border-ide-border px-2 py-1 text-xs">
                  <input type="checkbox" aria-label={`Include ${filePath}`} checked={included.includes(filePath)} disabled={Boolean(pending)}
                    onChange={({ target }) => {
                      setIncluded((previous) => target.checked ? [...previous, filePath] : previous.filter((item) => item !== filePath));
                      setVerification(undefined);
                      setError("");
                    }} />
                  <button aria-pressed={filePath === tab} onClick={() => setTab(filePath)}
                    className={filePath === tab ? "text-primary" : "text-foreground"}>{filePath} · +{stats.added} −{stats.removed}</button>
                </div>
              ))}
            </div>
            <div className="h-[min(48vh,450px)] min-h-40 overflow-hidden rounded border border-ide-border">
              <DiffEditor key={current.filePath} original={current.originalContent} modified={current.proposedContent}
                originalModelPath={`review-before/${current.filePath}`} modifiedModelPath={`review-after/${current.filePath}`}
                theme="vs-dark" options={{ readOnly: true, originalEditable: false, automaticLayout: true }} />
            </div>
            {verification && <div role="status" className="rounded border border-ide-border p-2 text-sm">
              {verification.status === "passed" ? "Passed" : verification.status === "failed" ? "Failed" : "Unavailable"}
              <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap text-xs text-muted-foreground">{verification.diagnostics}</pre>
            </div>}
            <div className="flex flex-wrap justify-end gap-2">
              <button className={button} disabled={Boolean(pending) || !included.length}
                onClick={() => void run("verify", async () => { setVerification(await api.verifyChanges(token, selectedChanges())); })}>
                {pending === "verify" ? "Checking…" : "Verify selected"}
              </button>
              <button className={`${button} bg-primary text-primary-foreground`}
                disabled={Boolean(pending) || !included.length || verification?.status === "failed"}
                onClick={() => void run("apply", async () => {
                  await api.applyChanges(token, selectedChanges());
                  onClose();
                  await onApplied();
                })}>
                {pending === "apply" ? "Applying…" : `Apply ${included.length} selected`}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
