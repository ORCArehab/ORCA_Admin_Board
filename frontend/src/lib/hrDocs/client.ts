/**
 * Browser-only client for the private HR documents service. Requests go straight from the HR
 * approver's browser to the configured service origin (VPN only) with the service's own session cookie,
 * sent by `credentials: "include"` (same-site in production, so the cookie can be SameSite=Lax).
 */
import { connectionFromProbe, errorMessage, parseActivity, parseQueue, serviceUrl, type Activity, type Connection, type QueueItem } from "./model";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const SIGN_IN_AGAIN = "Your HR documents sign-in has ended. Sign in again.";

export class HrDocsError extends Error {
  constructor(
    message: string,
    /** HTTP status; null when the service never answered. 401 means "signed out": the page shows sign-in. */
    readonly status: number | null,
  ) {
    super(message);
  }
}

/** Each probe request gets its own budget, so a slow /v1/health can't eat /v1/me's. */
export const PROBE_TIMEOUT_MS = 5000;
const ACTION_TIMEOUT_MS = 30_000;

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export function createHrDocsClient(baseUrl: string, fetchImpl: FetchLike = (i, init) => fetch(i, init)) {
  /**
   * The CSRF token from the last successful /v1/me. Only a definitive answer changes it (a new token,
   * or signed-out/not-HR clears it); a probe that merely failed never does, so a background refresh
   * can't pull it out from under an action in progress.
   */
  let csrfToken: string | null = null;

  async function timedFetch(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(serviceUrl(baseUrl, path), { ...init, credentials: "include", cache: "no-store", mode: "cors", signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function call(path: string, init: RequestInit = {}): Promise<unknown> {
    let res: Response;
    try {
      res = await timedFetch(path, init, ACTION_TIMEOUT_MS);
    } catch {
      throw new HrDocsError("Can't reach the HR documents service. Check that the ORCA VPN is on.", null);
    }
    const body = await readJson(res);
    if (res.status === 401) csrfToken = null;
    if (!res.ok) throw new HrDocsError(errorMessage(res.status, body), res.status);
    return body;
  }

  async function probe(): Promise<Connection> {
    try {
      const health = await timedFetch("/v1/health", {}, PROBE_TIMEOUT_MS);
      if (!health.ok) return { kind: "unreachable" };
    } catch {
      return { kind: "unreachable" };
    }
    let res: Response;
    try {
      res = await timedFetch("/v1/me", {}, PROBE_TIMEOUT_MS);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return { kind: "unreachable" };
      return { kind: "refused" };
    }
    const connection = connectionFromProbe(res.status, await readJson(res));
    if (connection.kind === "ready") csrfToken = connection.csrfToken;
    else if (connection.kind === "signed-out" || connection.kind === "not-hr") csrfToken = null;
    return connection;
  }

  /** Never sends a POST without the CSRF token: re-probes once, else "sign in again". */
  async function postHeaders(): Promise<Record<string, string>> {
    if (!csrfToken) await probe();
    if (!csrfToken) throw new HrDocsError(SIGN_IN_AGAIN, 401);
    return { "X-CSRF-Token": csrfToken };
  }

  return {
    /** unreachable = no answer or /v1/health not ok; refused = CORS; service-error = /v1/me 5xx. */
    probe,

    async queue(): Promise<QueueItem[]> {
      return parseQueue(await call("/v1/hr/queue"));
    },

    /** One employee's HR documents activity (HR only; the service re-checks the role and audits the lookup). */
    async activity(personId: string): Promise<Activity> {
      return parseActivity(await call(`/v1/hr/people/${encodeURIComponent(personId)}/activity`));
    },

    /** Deny needs no security key; approval does, on the service's own page. */
    async deny(requestId: string): Promise<void> {
      await call(`/v1/hr/requests/${encodeURIComponent(requestId)}/deny`, { method: "POST", headers: await postHeaders() });
    },
  };
}

export type HrDocsClient = ReturnType<typeof createHrDocsClient>;
