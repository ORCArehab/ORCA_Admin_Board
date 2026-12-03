/**
 * Browser-only client for the private HR documents service. Requests go straight from the HR
 * approver's browser to hr-pilot.orca.internal (VPN only) with the service's own session cookie.
 */
import { connectionFromProbe, errorMessage, parseQueue, type Connection, type QueueItem } from "./model";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class HrDocsError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}

const PROBE_TIMEOUT_MS = 5000;

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export function createHrDocsClient(baseUrl: string, fetchImpl: FetchLike = (i, init) => fetch(i, init)) {
  let csrfToken: string | null = null;

  async function call(path: string, init: RequestInit = {}): Promise<unknown> {
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, { ...init, credentials: "include", cache: "no-store", mode: "cors" });
    } catch {
      throw new HrDocsError("Can't reach the HR documents service. Check that the ORCA VPN is on.", null);
    }
    const body = await readJson(res);
    if (!res.ok) throw new HrDocsError(errorMessage(res.status, body), res.status);
    return body;
  }

  return {
    async probe(): Promise<Connection> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
      const get = (path: string) => fetchImpl(`${baseUrl}${path}`, { credentials: "include", cache: "no-store", mode: "cors", signal: controller.signal });
      try {
        try {
          await get("/v1/health");
        } catch {
          csrfToken = null;
          return connectionFromProbe(null, null);
        }
        try {
          const res = await get("/v1/me");
          const connection = connectionFromProbe(res.status, await readJson(res));
          csrfToken = connection.kind === "ready" ? connection.csrfToken : null;
          return connection;
        } catch {
          csrfToken = null;
          return { kind: "refused" };
        }
      } finally {
        clearTimeout(timer);
      }
    },

    async queue(): Promise<QueueItem[]> {
      return parseQueue(await call("/v1/hr/queue"));
    },

    /** Deny needs no security key; approval does, on the service's own page. */
    async deny(requestId: string): Promise<void> {
      await call(`/v1/hr/requests/${encodeURIComponent(requestId)}/deny`, {
        method: "POST",
        headers: csrfToken ? { "X-CSRF-Token": csrfToken } : {},
      });
    },
  };
}

export type HrDocsClient = ReturnType<typeof createHrDocsClient>;
