/**
 * HR document requests (pilot): shapes from the private `orca-hr-docs` service and the pure logic
 * the HR queue page uses. The service lives on ORCA's office server and is reachable only over the
 * WireGuard VPN; this app's browser page talks to it directly. Nothing here goes through this app's
 * server, Vercel, or the ORCA Backend API.
 *
 * YubiKey enrolment and approval are WebAuthn ceremonies for RP ID hr-pilot.orca.internal, so they
 * must run on a page served by the service itself (/hr/enroll, /hr/approve/{id}). This app only opens
 * those pages; it never calls navigator.credentials.
 */

export const DEFAULT_HR_DOCS_URL = "https://hr-pilot.orca.internal:8443";

/** The pilot is off unless NEXT_PUBLIC_HR_DOCS_ENABLED=true. */
export const isHrDocsEnabled = () => process.env.NEXT_PUBLIC_HR_DOCS_ENABLED === "true";

export function resolveBaseUrl(configured: string | undefined | null): string {
  const value = (configured ?? "").trim().replace(/\/+$/, "");
  if (!value) return DEFAULT_HR_DOCS_URL;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return DEFAULT_HR_DOCS_URL;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return DEFAULT_HR_DOCS_URL;
  }
}

export const hrDocsBaseUrl = () => resolveBaseUrl(process.env.NEXT_PUBLIC_HR_DOCS_URL);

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

export type Connection =
  | { kind: "checking" }
  | { kind: "unreachable" }
  | { kind: "refused" }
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
  return { kind: "unreachable" };
}

/** The service's own WebAuthn pages. Opened in a new tab; the ceremony runs on the service's origin. */
export const approvePageUrl = (baseUrl: string, requestId: string) => `${baseUrl}/hr/approve/${encodeURIComponent(requestId)}`;
export const enrollPageUrl = (baseUrl: string) => `${baseUrl}/hr/enroll`;

export function signInEntryUrl(baseUrl: string, returnTo: string): string {
  const url = new URL("/v1/auth/sign-in", baseUrl);
  url.searchParams.set("return_to", returnTo);
  url.searchParams.set("via", "admin");
  return url.toString();
}

/** Sign-in handoff (see the HR docs pilot CONTRACT): the service's state and the API's code are 43-char base64url. */
export const HANDOFF_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const isValidHandoffToken = (value: unknown): value is string => typeof value === "string" && HANDOFF_TOKEN_PATTERN.test(value);

export function handoffCallbackUrl(baseUrl: string, code: string, state: string): string {
  const url = new URL("/v1/auth/callback", baseUrl);
  url.searchParams.set("code", code);
  url.searchParams.set("state", state);
  return url.toString();
}

export function errorMessage(status: number, body: unknown): string {
  const code = body && typeof body === "object" ? (body as { error?: unknown }).error : null;
  if (status === 401 || code === "not_signed_in") return "Your HR documents sign-in has ended. Sign in again.";
  if (status === 403) return "Your account isn't allowed to do this (HR only).";
  if (status === 404) return "That request wasn't found.";
  if (status === 409) return "That request was already decided.";
  return "Something went wrong on the HR documents service. Please try again.";
}
