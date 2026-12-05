import { useEffect, useState } from "react";
import { api } from "../api";
import type { WorkspaceAuditEvent, WorkspaceKeyStatus, WorkspaceMember, WorkspaceRole } from "../types";

export function WorkspaceSettings({ token, onClose }: { token: string; onClose: () => void }) {
  const [key, setKey] = useState<WorkspaceKeyStatus>();
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [events, setEvents] = useState<WorkspaceAuditEvent[]>([]);
  const [secret, setSecret] = useState("");
  const [accountId, setAccountId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [role, setRole] = useState<WorkspaceRole>("viewer");
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");

  async function refresh() {
    const [settings, audit] = await Promise.all([api.getWorkspaceSettings(token), api.getWorkspaceAudit(token)]);
    setKey(settings.key);
    setAccountId(settings.accountId);
    setMembers(settings.members);
    setEvents(audit.events);
  }

  async function update(action: () => Promise<unknown>) {
    setPending(true);
    setError("");
    try {
      await action();
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Workspace settings could not be saved.");
    } finally {
      setPending(false);
    }
  }

  useEffect(() => { void update(async () => {}); }, [token]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="workspace-title"
        className="max-h-[90vh] w-full max-w-xl space-y-5 overflow-auto rounded-xl border border-ide-border bg-ide-panel p-5 text-sm text-foreground">
        <div className="flex justify-between gap-4">
          <h2 id="workspace-title" className="text-lg font-semibold">My workspace settings</h2>
          <button className="rounded border border-ide-border px-3 py-1" onClick={onClose}>Close</button>
        </div>

        {error && <p role="alert" className="text-rose-300">{error}</p>}
        <section className="space-y-2">
          <h3 className="font-semibold">Gemini API key</h3>
          <p className="text-muted-foreground">{key?.configured ? "Workspace key configured" : "No workspace key configured"}</p>
          {key && !key.vaultAvailable && <p className="text-amber-300">Credential storage is unavailable on this server.</p>}
          <form className="flex flex-wrap gap-2" onSubmit={(event) => {
            event.preventDefault();
            const entered = secret;
            setSecret("");
            void update(() => api.setWorkspaceKey(token, entered));
          }}>
            <input aria-label="Gemini API key" type="password" autoComplete="new-password" value={secret}
              onChange={(event) => setSecret(event.target.value)} className="min-w-0 flex-1 rounded border border-ide-border bg-ide-editor px-2 py-1" />
            <button disabled={pending || !secret.trim() || !key?.vaultAvailable}
              className="rounded bg-primary px-3 py-1 text-primary-foreground disabled:opacity-50">
              {key?.configured ? "Rotate key" : "Save key"}
            </button>
            {key?.configured && <button type="button" disabled={pending}
              onClick={() => void update(() => api.revokeWorkspaceKey(token))}
              className="rounded border border-rose-500/40 px-3 py-1 text-rose-300">Revoke</button>}
          </form>
        </section>

        <section className="space-y-2 border-t border-ide-border pt-4">
          <h3 className="font-semibold">Workspace members</h3>
          {accountId && <label className="block text-xs text-muted-foreground">
            Your account ID
            <input readOnly value={accountId} onFocus={(event) => event.target.select()}
              className="mt-1 block w-full rounded border border-ide-border bg-ide-editor px-2 py-1 font-mono" />
          </label>}
          <form className="flex flex-wrap gap-2" onSubmit={(event) => {
            event.preventDefault();
            void update(async () => { await api.setWorkspaceMember(token, memberId, role); setMemberId(""); });
          }}>
            <input aria-label="Member account ID" placeholder="Member account ID" required value={memberId}
              onChange={(event) => setMemberId(event.target.value)} className="min-w-0 flex-1 rounded border border-ide-border bg-ide-editor px-2 py-1" />
            <select aria-label="Member role" value={role} onChange={(event) => setRole(event.target.value as WorkspaceRole)}
              className="rounded border border-ide-border bg-ide-editor px-2 py-1">
              <option value="viewer">Viewer</option><option value="editor">Editor</option>
            </select>
            <button disabled={pending} className="rounded bg-primary px-3 py-1 text-primary-foreground disabled:opacity-50">Save access</button>
          </form>
          <ul className="space-y-2">
            {members.map((member) => (
              <li key={member.userId} className="flex items-center justify-between gap-2">
                <span className="break-all">{member.email} · {member.role}</span>
                <button disabled={pending} onClick={() => void update(() => api.removeWorkspaceMember(token, member.userId))}
                  className="text-rose-300">Remove</button>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-2 border-t border-ide-border pt-4">
          <div className="flex justify-between gap-4">
            <h3 className="font-semibold">Recent audit events</h3>
            <button disabled={pending} onClick={() => void update(async () => {})} className="text-primary">Refresh</button>
          </div>
          {events.length === 0 && !pending && <p className="text-muted-foreground">No events yet.</p>}
          <ul className="max-h-44 space-y-1 overflow-auto text-xs text-muted-foreground">
            {events.map((event) => <li key={event._id}>
              {new Date(event.createdAt).toLocaleString()} · {event.action}
              {event.status ? ` · ${event.status}` : ""}{event.files ? ` · ${event.files.length} files` : ""}
              {event.actorId === accountId ? " · You" : event.actorId
                ? ` · ${members.find((member) => member.userId === event.actorId)?.email ?? event.actorId}` : " · Background"}
            </li>)}
          </ul>
        </section>
      </section>
    </div>
  );
}
