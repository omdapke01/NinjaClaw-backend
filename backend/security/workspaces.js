import { randomUUID } from "node:crypto";
import { decryptCredential, encryptCredential } from "./keyVault.js";

const minute = 60_000;
export const workspaceRoles = ["editor", "viewer"];

export class WorkspaceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class WorkspaceService {
  constructor(db, { masterKey, localApiKey, models, requestsPerMinute, tokensPerMinute, concurrentRequests }) {
    this.members = db.collection("workspaceMembers");
    this.credentials = db.collection("workspaceCredentials");
    this.budgets = db.collection("workspaceAiBudgets");
    this.leases = db.collection("workspaceAiLeases");
    this.audit = db.collection("workspaceAudit");
    Object.assign(this, { masterKey, localApiKey, models, requestsPerMinute, tokensPerMinute, concurrentRequests });
  }

  async setup() {
    await Promise.all([
      this.members.createIndex({ workspaceId: 1, userId: 1 }, { unique: true }),
      this.members.createIndex({ userId: 1 }),
      this.budgets.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      this.leases.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      this.audit.createIndex({ workspaceId: 1, createdAt: -1 })
    ]);
  }

  async role(workspaceId, actorId) {
    if (workspaceId === actorId) return "owner";
    const membership = await this.members.findOne({ workspaceId, userId: actorId });
    return workspaceRoles.includes(membership?.role) ? membership.role : null;
  }

  async visibleWorkspaces(actorId) {
    const rows = await this.members.find({ userId: actorId, role: { $in: workspaceRoles } }).toArray();
    return new Map([[actorId, "owner"], ...rows.map(({ workspaceId, role }) => [workspaceId, role])]);
  }

  async keyStatus(workspaceId) {
    const key = await this.credentials.findOne({ _id: workspaceId }, { projection: { updatedAt: 1 } });
    return { configured: Boolean(key), updatedAt: key?.updatedAt ?? null, vaultAvailable: Boolean(this.masterKey) };
  }

  async setKey(workspaceId, apiKey) {
    if (!this.masterKey) throw new WorkspaceError(503, "Workspace credential storage is unavailable.");
    const timestamp = new Date();
    await this.credentials.updateOne({ _id: workspaceId }, {
      $set: { credential: encryptCredential(this.masterKey, workspaceId, apiKey), updatedAt: timestamp }
    }, { upsert: true });
  }

  async provider(workspaceId, purpose) {
    const stored = await this.credentials.findOne({ _id: workspaceId });
    const model = purpose === "completion" ? this.models.completion : purpose === "multi-file" ? this.models.multiFile : this.models.standard;
    if (!stored) return { apiKey: this.localApiKey, model, credentialRevision: "local" };
    try {
      if (!this.masterKey) throw new Error("No master key");
      return {
        apiKey: decryptCredential(this.masterKey, workspaceId, stored.credential),
        model,
        credentialRevision: stored.credential.revision
      };
    } catch {
      throw new WorkspaceError(503, "The workspace Gemini credential could not be opened.");
    }
  }

  async withBudget(workspaceId, estimatedTokens, action) {
    const started = Date.now();
    const leaseId = randomUUID();
    let leaseKey;
    for (let slot = 0; slot < this.concurrentRequests; slot++) {
      const id = `${workspaceId}:${slot}`;
      try {
        const lease = await this.leases.findOneAndUpdate(
          { _id: id, expiresAt: { $lte: new Date(started) } },
          { $set: { leaseId, expiresAt: new Date(started + minute) } },
          { upsert: true, returnDocument: "after" }
        );
        if (lease?.leaseId === leaseId) {
          leaseKey = id;
          break;
        }
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
    }
    if (!leaseKey) throw new WorkspaceError(429, "The workspace has too many active AI requests.");

    try {
      const windowStart = Math.floor(started / minute) * minute;
      const id = `${workspaceId}:${windowStart}`;
      try {
        await this.budgets.updateOne({ _id: id }, {
          $setOnInsert: { requests: 0, tokens: 0, expiresAt: new Date(windowStart + 2 * minute) }
        }, { upsert: true });
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
      const reserved = await this.budgets.updateOne({
        _id: id,
        requests: { $lt: this.requestsPerMinute },
        tokens: { $lte: this.tokensPerMinute - estimatedTokens }
      }, { $inc: { requests: 1, tokens: estimatedTokens } });
      if (!reserved.matchedCount) throw new WorkspaceError(429, "The workspace reached its AI request or token budget.");
      return await action();
    } finally {
      await this.leases.deleteOne({ _id: leaseKey, leaseId }).catch(() => {});
    }
  }

  record({ workspaceId, actorId, action, projectId, model, status, files, memberId, role, session }) {
    return this.audit.insertOne({
      workspaceId, actorId, action, projectId, model, status, files, memberId, role, createdAt: new Date()
    }, { session, ignoreUndefined: true });
  }
}
