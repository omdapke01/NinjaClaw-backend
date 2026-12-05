import { WorkspaceError } from "../security/workspaces.js";

export function createRunnerClient({ baseUrl, token }) {
  let origin;
  if (baseUrl && token?.length >= 32) {
    const parsed = new URL(baseUrl);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname);
    if ((parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback)) &&
        !parsed.username && !parsed.password && parsed.pathname === "/" && !parsed.search && !parsed.hash) {
      origin = parsed.origin;
    } else {
      throw new Error("RUNNER_SERVICE_URL must be an HTTPS origin or a local HTTP origin.");
    }
  }

  return {
    available: Boolean(origin),
    async request(path, body) {
      if (!origin) throw new WorkspaceError(503, "The isolated runner is not configured.");
      let response;
      let result;
      try {
        response = await fetch(new URL(path, origin), {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(path === "/v1/runs" ? 12000 : 5000)
        });
        result = await response.json();
      } catch {
        throw new WorkspaceError(503, "The isolated runner is unavailable.");
      }
      if (!response.ok) {
        if ([400, 404, 409, 413, 429].includes(response.status) && typeof result?.message === "string") {
          throw new WorkspaceError(response.status, result.message);
        }
        throw new WorkspaceError(503, "The isolated runner is unavailable.");
      }
      return result;
    }
  };
}
