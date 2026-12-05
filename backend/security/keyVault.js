import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";

function seal(key, value, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  return {
    iv: iv.toString("base64"),
    ciphertext: Buffer.concat([cipher.update(value), cipher.final()]).toString("base64"),
    tag: cipher.getAuthTag().toString("base64")
  };
}

function open(key, value, aad) {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(value.iv, "base64"));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(value.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(value.ciphertext, "base64")), decipher.final()]);
}

export function vaultMasterKey(config = "") {
  if (!config) return null;
  if (!/^[a-fA-F0-9]{64}$/.test(config)) throw new Error("WORKSPACE_KEY_ENCRYPTION_KEY must contain 64 hexadecimal characters.");
  return Buffer.from(config, "hex");
}

export function encryptCredential(master, workspaceId, apiKey) {
  const revision = randomUUID();
  const dataKey = randomBytes(32);
  const context = JSON.stringify(["gemini", workspaceId, revision, 1]);
  return {
    version: 1, revision,
    wrappedKey: seal(master, dataKey, `key:${context}`),
    secret: seal(dataKey, Buffer.from(apiKey), `secret:${context}`)
  };
}

export function decryptCredential(master, workspaceId, credential) {
  if (credential.version !== 1) throw new Error("Unsupported workspace credential format.");
  const context = JSON.stringify(["gemini", workspaceId, credential.revision, credential.version]);
  const dataKey = open(master, credential.wrappedKey, `key:${context}`);
  return open(dataKey, credential.secret, `secret:${context}`).toString("utf8");
}
