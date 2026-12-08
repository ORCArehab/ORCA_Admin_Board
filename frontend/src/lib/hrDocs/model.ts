/**
 * HR document requests (pilot): shapes from the private `orca-hr-docs` service and the pure logic
 * the HR queue page uses. The service lives on ORCA's office server and is reachable only over the
 * WireGuard VPN; this app's browser page talks to it directly. Nothing here goes through this app's
 * server, Vercel, or the ORCA Backend API.
 *
 * YubiKey enrolment and approval are WebAuthn ceremonies for the service's own hostname as RP ID, so they
 * must run on a page served by the service itself (/hr/enroll, /hr/approve/{id}). This app only opens
 * those pages; it never calls navigator.credentials.
 */

export const DEFAULT_HR_DOCS_URL = "https://hr-pilot.orca.internal:8443";

/** The pilot is off unless NEXT_PUBLIC_HR_DOCS_ENABLED=true. */
export const isHrDocsEnabled = () => process.env.NEXT_PUBLIC_HR_DOCS_ENABLED === "true";

export type ServiceBase = { ok: true; baseUrl: string } | { ok: false; error: string };

/**
 * Reads the configured service address (NEXT_PUBLIC_HR_DOCS_URL; production:
 * https://hrdocs.orcarehab.com:8443). Unset → the pilot default, but only outside production: a
 * production build never falls back to the pilot host, and an unset value is a configuration error.
 * A value that is set must be an https origin with no path, query, fragment or credentials; anything
 * else is a configuration error, never a silent fallback.
 */
export function parseServiceBase(configured: string | undefined | null, { production = false }: { production?: boolean } = {}): ServiceBase {
  const value = (configured ?? "").trim();
  if (!value) {
    if (production) return { ok: false, error: "NEXT_PUBLIC_HR_DOCS_URL must be set in production." };
    return { ok: true, baseUrl: DEFAULT_HR_DOCS_URL };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: "NEXT_PUBLIC_HR_DOCS_URL is not a valid URL." };
  }
  if (url.protocol !== "https:") return { ok: false, error: "NEXT_PUBLIC_HR_DOCS_URL must use https." };
  if (url.username || url.password) return { ok: false, error: "NEXT_PUBLIC_HR_DOCS_URL must not contain credentials." };
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    return { ok: false, error: "NEXT_PUBLIC_HR_DOCS_URL must be an origin only (no path, query or fragment)." };
  }
  return { ok: true, baseUrl: url.origin };
}

/** The service's address, or a configuration error (logged) when NEXT_PUBLIC_HR_DOCS_URL is set but invalid. */
export function hrDocsServiceBase(): ServiceBase {
  const base = parseServiceBase(process.env.NEXT_PUBLIC_HR_DOCS_URL, { production: process.env.NODE_ENV === "production" });
  if (!base.ok) console.error(`[hr-requests] configuration error: ${base.error}`);
  return base;
}

/** The one way every service URL is built: the configured origin plus an absolute path and optional query. */
export function serviceUrl(baseUrl: string, path: string, params: Record<string, string> = {}): string {
  if (!path.startsWith("/")) throw new Error("service paths are absolute");
  const url = new URL(path, baseUrl);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

/** A date for display, or "—" when it is missing or unparseable. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" });
}

export interface QueueItem {
  requestId: string;
  documentId: string | null;
  documentLabel: string;
  requesterName: string;
  requesterEmail: string | null;
  createdAt: string | null;
  status: string;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : typeof value === "number" ? String(value) : null;
}

/** Reads `{requests:[...]}` (or a bare array). Entries without a request id are dropped. */
export function parseQueue(raw: unknown): QueueItem[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? (raw as { requests?: unknown }).requests : null;
  if (!Array.isArray(list)) return [];
  const items: QueueItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const r = entry as Record<string, unknown>;
    const requestId = str(r.request_id ?? r.id);
    if (!requestId) continue;
    const requester = (r.requester && typeof r.requester === "object" ? r.requester : {}) as Record<string, unknown>;
    items.push({
      requestId,
      documentId: str(r.document_id),
      documentLabel: str(r.document_label ?? r.label ?? r.filename) ?? "Document",
      requesterName: str(requester.display_name) ?? str(requester.email) ?? "Unknown employee",
      requesterEmail: str(requester.email),
      createdAt: str(r.created_at),
      status: str(r.status) ?? "pending",
    });
  }
  return items;
}

/** One line of an employee's HR documents activity (GET /v1/hr/people/{person_id}/activity). */
export type ActivityType = "uploaded" | "requested" | "approved" | "denied" | "viewed";
export interface ActivityEvent {
  at: string | null;
  type: ActivityType;
  documentLabel: string;
  requestId: string | null;
  by: string | null;
}
export interface Activity {
  events: ActivityEvent[];
  truncated: boolean;
}
const ACTIVITY_TYPES: readonly string[] = ["uploaded", "requested", "approved", "denied", "viewed"];
export const ACTIVITY_LABELS: Record<ActivityType, string> = {
  uploaded: "Uploaded",
  requested: "Requested to view",
  approved: "Request approved",
  denied: "Request denied",
  viewed: "Viewed",
};

/** Reads the activity body. Unknown event types and malformed entries are dropped, never shown raw. */
export function parseActivity(raw: unknown): Activity {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list = Array.isArray(b.events) ? b.events : [];
  const events: ActivityEvent[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const type = str(e.type);
    if (!type || !ACTIVITY_TYPES.includes(type)) continue;
    events.push({
      at: str(e.at),
      type: type as ActivityType,
      documentLabel: str(e.document_label) ?? "Document",
      requestId: str(e.request_id),
      by: str(e.by),
    });
  }
  return { events, truncated: b.truncated === true };
}

export type Connection =
  | { kind: "checking" }
  | { kind: "unreachable" }
  | { kind: "refused" }
  | { kind: "service-error"; status: number }
  | { kind: "signed-out" }
  | { kind: "not-hr" }
  | { kind: "ready"; displayName: string | null; csrfToken: string | null; enrolled: boolean };

/** Maps the /v1/me probe. `null` status = no answer at all (VPN off, certificate not trusted). */
export function connectionFromProbe(status: number | null, body: unknown): Connection {
  if (status === null) return { kind: "unreachable" };
  if (status === 401) return { kind: "signed-out" };
  if (status === 403) return { kind: "not-hr" };
  if (status >= 200 && status < 300) {
    const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    const roles = Array.isArray(b.roles) ? b.roles : [];
    const isHr = b.is_hr === true || roles.includes("HR");
    if (b.active === false || !isHr) return { kind: "not-hr" };
    return {
      kind: "ready",
      displayName: str(b.display_name) ?? str(b.email),
      csrfToken: str(b.csrf_token),
      enrolled: b.hr_enrolled === true || b.webauthn_enrolled === true,
    };
  }
  // Any other answer (5xx, or an unexpected 4xx): the service is up but misbehaving. Don't blame the VPN.
  return { kind: "service-error", status };
}

/** The service's own WebAuthn pages. Opened in a new tab; the ceremony runs on the service's origin. */
export const approvePageUrl = (baseUrl: string, requestId: string) => serviceUrl(baseUrl, `/hr/approve/${encodeURIComponent(requestId)}`);
export const enrollPageUrl = (baseUrl: string) => serviceUrl(baseUrl, "/hr/enroll");

export function signInEntryUrl(baseUrl: string, returnTo: string): string {
  return serviceUrl(baseUrl, "/v1/auth/sign-in", { return_to: returnTo, via: "admin" });
}

/** Sign-in handoff (see the HR docs pilot CONTRACT): the service's state and the API's code are 43-char base64url. */
export const HANDOFF_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const isValidHandoffToken = (value: unknown): value is string => typeof value === "string" && HANDOFF_TOKEN_PATTERN.test(value);

export function handoffCallbackUrl(baseUrl: string, code: string, state: string): string {
  return serviceUrl(baseUrl, "/v1/auth/callback", { code, state });
}

export function errorMessage(status: number, body: unknown): string {
  const code = body && typeof body === "object" ? (body as { error?: unknown }).error : null;
  if (status === 401 || code === "not_signed_in") return "Your HR documents sign-in has ended. Sign in again.";
  if (status === 403) return "Your account isn't allowed to do this (HR only).";
  if (status === 404) return "That request wasn't found.";
  if (status === 409) return "That request was already decided.";
  return "Something went wrong on the HR documents service. Please try again.";
}
