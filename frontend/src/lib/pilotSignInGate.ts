/**
 * HR docs PILOT sign-in gate. The HR documents pilot runs the portal locally against a PILOT ORCA
 * Backend API on the Mac (synthetic @hrpilot.test people, no Google). This decides whether the
 * Google-free pilot sign-in exists at all. Every condition must hold; otherwise the provider is
 * never registered and the sign-in page doesn't offer it:
 *
 *   - NODE_ENV is not "production" (`next build`/`next start` set it, and Next inlines it, so in a
 *     production build this whole path is dead code; next.config.ts also fails the build if the
 *     flag is set while building for production);
 *   - HRDOCS_PILOT_SIGNIN is exactly "true";
 *   - the ORCA API URL is plain http on a loopback host (the pilot Backend on this Mac), never a
 *     deployed API;
 *   - and, per sign-in, the email is on the synthetic pilot domain (HRDOCS_PILOT_EMAIL_DOMAIN, which
 *     must itself end in ".test"; default hrpilot.test).
 *
 * Pure: takes the environment as an argument, so the tests can prove each refusal.
 */

export const PILOT_PROVIDER_ID = "hrdocs-pilot";
export const DEFAULT_PILOT_EMAIL_DOMAIN = "hrpilot.test";

type Env = Record<string, string | undefined>;

export type PilotGate = { enabled: true; emailDomain: string } | { enabled: false; reason: string };

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function isLoopbackHttpUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

export function pilotSignInGate(env: Env, apiUrlVar: string): PilotGate {
  if (env.NODE_ENV === "production") return { enabled: false, reason: "production build" };
  if (env.VERCEL || env.VERCEL_ENV) return { enabled: false, reason: "running on Vercel" };
  if (env.HRDOCS_PILOT_SIGNIN !== "true") return { enabled: false, reason: "HRDOCS_PILOT_SIGNIN is not true" };
  if (!isLoopbackHttpUrl(env[apiUrlVar])) return { enabled: false, reason: `${apiUrlVar} is not a loopback pilot API` };
  const emailDomain = (env.HRDOCS_PILOT_EMAIL_DOMAIN ?? DEFAULT_PILOT_EMAIL_DOMAIN).trim().toLowerCase().replace(/^@/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.test$/.test(emailDomain)) return { enabled: false, reason: "pilot email domain must end in .test" };
  return { enabled: true, emailDomain };
}

/** Whether `email` may use pilot sign-in under `gate`. Exact domain match, one "@", no surrounding spaces. */
export function isPilotEmail(gate: PilotGate, email: unknown): email is string {
  if (!gate.enabled || typeof email !== "string") return false;
  const normalized = email.trim().toLowerCase();
  const parts = normalized.split("@");
  return parts.length === 2 && /^[a-z0-9._+-]+$/.test(parts[0]) && parts[1] === gate.emailDomain;
}

/** For next.config.ts: refuse to build for production with the pilot flag set. */
export function assertNoPilotInProductionBuild(env: Env): void {
  if (env.NODE_ENV === "production" && env.HRDOCS_PILOT_SIGNIN) {
    throw new Error("HRDOCS_PILOT_SIGNIN must not be set for a production build (HR docs pilot sign-in is local-only).");
  }
}
