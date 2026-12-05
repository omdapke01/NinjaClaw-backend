import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { maxSnapshotBytes, validateSnapshot } from "./snapshot.js";

export class SnapshotStore {
  constructor({ bucket, endpoint, client = new S3Client({ endpoint, forcePathStyle: Boolean(endpoint) }) }) {
    if (!bucket) throw new Error("RUNNER_SNAPSHOT_BUCKET is required for durable runs.");
    this.client = client;
    this.bucket = bucket;
  }

  async put(runId, snapshot) {
    const key = `ninjaclaw-runs/${runId}/${snapshot.snapshotId}.json`;
    const result = await this.client.send(new PutObjectCommand({
      Bucket: this.bucket, Key: key, Body: JSON.stringify(snapshot),
      ContentType: "application/json", IfNoneMatch: "*"
    }), { abortSignal: AbortSignal.timeout(8000) });
    return { key, versionId: result.VersionId, snapshotId: snapshot.snapshotId };
  }

  async get(reference) {
    const { Body, ContentLength } = await this.client.send(new GetObjectCommand({
      Bucket: this.bucket, Key: reference.key, VersionId: reference.versionId
    }), { abortSignal: AbortSignal.timeout(5000) });
    const limit = maxSnapshotBytes + 8192;
    if (!Body || ContentLength > limit) {
      Body?.destroy();
      throw new Error("Invalid run snapshot size.");
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of Body) {
      size += chunk.length;
      if (size > limit) {
        Body.destroy();
        throw new Error("Invalid run snapshot size.");
      }
      chunks.push(chunk);
    }
    const snapshot = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (snapshot.snapshotId !== reference.snapshotId || !validateSnapshot(snapshot)) throw new Error("Run snapshot integrity check failed.");
    return snapshot;
  }

  close() {
    this.client.destroy();
  }
}
