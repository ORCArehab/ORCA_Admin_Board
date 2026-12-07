import "server-only";
import { canUseApp } from "@/lib/access";
import { OrcaApiError, orcaApiRequest } from "@/lib/orcaApi";
import { isPilotEmail, pilotSignInGate, type PilotGate } from "@/lib/pilotSignInGate";

/** The signed-in person (Admin or HR), as shown in the app. */
export interface AdminUser {
  id: string;
  email: string;
  name: string;
  image: string | null;
  roles: string[];
}

/** The ORCA API's user token for this session. Kept only in the encrypted session cookie. */
export interface ApiSession {
  token: string;
  expiresAt: string;
  /** When the token and roles were last fetched (ms since epoch). */
  refreshedAt: number;
}

interface ApiSessionResponse {
  person: { id: string; email: string; name: string | null; imageUrl: string | null; active: boolean; roles: string[] };
  token: string;
  expiresAt: string;
}

export type SignInOutcome =
  | { ok: true; user: AdminUser; apiSession: ApiSession }
  | { ok: false; reason: "not-admin" | "disabled" | "conflict" | "unavailable" };


function toResult(response: ApiSessionResponse, fallbackImage: string | null) {
  const { person } = response;
  return {
    user: {
      id: person.id,
      email: person.email,
      name: person.name ?? person.email,
      image: person.imageUrl ?? fallbackImage,
      roles: person.roles,
    },
    apiSession: { token: response.token, expiresAt: response.expiresAt, refreshedAt: Date.now() },
  };
}

/** Exchanges this sign-in's Google ID token (which the API verifies itself) for the person's roles and a user token. */
export async function signInWithApi(idToken: string | undefined, image: string | null): Promise<SignInOutcome> {
  if (!idToken) return { ok: false, reason: "unavailable" };
  try {
    const response = await orcaApiRequest<ApiSessionResponse>("/v1/identity/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken }),
    });
    if (!canUseApp(response.person.roles)) return { ok: false, reason: "not-admin" };
    return { ok: true, ...toResult(response, image) };
  } catch (error) {
    if (error instanceof OrcaApiError && error.status === 403) return { ok: false, reason: "disabled" };
    if (error instanceof OrcaApiError && error.status === 409) return { ok: false, reason: "conflict" };
    console.error("[auth] ORCA API sign-in failed", { error: String(error) });
    return { ok: false, reason: "unavailable" };
  }
}

/**
 * HR docs PILOT sign-in (local only, synthetic people, no Google). Off unless every condition in
 * pilotSignInGate.ts holds (never in a production build, explicit HRDOCS_PILOT_SIGNIN=true, loopback
 * ORCA_API_URL, @hrpilot.test email). The pilot Backend API's DEV-ONLY POST /dev/identity/sessions
 * returns what /v1/identity/sessions does, so the rest of the session runs unchanged.
 */
export function pilotGate(): PilotGate {
  return pilotSignInGate(process.env, "ORCA_API_URL");
}

export async function signInWithPilot(email: unknown): Promise<SignInOutcome> {
  const gate = pilotGate();
  if (!isPilotEmail(gate, email)) return { ok: false, reason: "disabled" };
  try {
    const response = await orcaApiRequest<ApiSessionResponse>("/dev/identity/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email.trim().toLowerCase() }),
    });
    if (!isPilotEmail(gate, response.person?.email)) return { ok: false, reason: "disabled" };
    if (!canUseApp(response.person.roles)) return { ok: false, reason: "not-admin" };
    return { ok: true, ...toResult(response, null) };
  } catch (error) {
    if (error instanceof OrcaApiError && error.status === 403) return { ok: false, reason: "disabled" };
    console.error("[auth] pilot sign-in failed", { status: error instanceof OrcaApiError ? error.status : null });
    return { ok: false, reason: "unavailable" };
  }
}

/**
 * A fresh token and current roles. "signed-out" when the person was
 * deactivated, lost every role that opens this app, or signed in too long ago.
 */
export async function refreshWithApi(
  session: ApiSession,
  current: AdminUser,
): Promise<{ user: AdminUser; apiSession: ApiSession } | "signed-out" | "unavailable"> {
  try {
    const response = await orcaApiRequest<ApiSessionResponse>("/v1/identity/sessions/refresh", {
      method: "POST",
      userToken: session.token,
    });
    if (!canUseApp(response.person.roles)) return "signed-out";
    return toResult(response, current.image);
  } catch (error) {
    if (error instanceof OrcaApiError && error.status === 401) return "signed-out";
    console.error("[auth] ORCA API session refresh failed", { error: String(error) });
    return "unavailable";
  }
}
