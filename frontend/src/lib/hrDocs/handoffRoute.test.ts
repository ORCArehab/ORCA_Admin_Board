import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Contract-level check of GET /hr-requests/handoff with the session and ORCA API mocked.
vi.mock("server-only", () => ({}));
const auth = vi.fn();
vi.mock("@/auth", () => ({ auth: () => auth() }));
vi.mock("@/lib/apiRoute", () => ({ userTokenFor: async () => "user-token-placeholder" }));
const orcaApiRequest = vi.fn();
vi.mock("@/lib/orcaApi", async () => {
  class OrcaApiError extends Error {
    constructor(readonly status: number) {
      super(String(status));
    }
  }
  return { OrcaApiError, orcaApiRequest: (...a: unknown[]) => orcaApiRequest(...a) };
});

const { GET } = await import("@/app/(dashboard)/hr-requests/handoff/route");
const { OrcaApiError } = await import("@/lib/orcaApi");
const { NextRequest } = await import("next/server");

const STATE = "S".repeat(43);
const CODE = "C".repeat(43);
const call = (state: string) => GET(new NextRequest(`http://localhost:3001/hr-requests/handoff?state=${state}`));
const signedIn = (roles: string[]) => auth.mockResolvedValue({ user: { id: "p", email: "e@example.test", name: "n", image: null, roles } });

describe("GET /hr-requests/handoff", () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_HR_DOCS_ENABLED", "true");
    auth.mockReset();
    orcaApiRequest.mockReset();
  });

  it("is a 404 when the pilot is off, and never calls the API", async () => {
    signedIn(["HR"]);
    for (const value of ["", "false", "1"]) {
      vi.stubEnv("NEXT_PUBLIC_HR_DOCS_ENABLED", value);
      expect((await call(STATE)).status).toBe(404);
    }
    expect(orcaApiRequest).not.toHaveBeenCalled();
    expect(auth).not.toHaveBeenCalled();
  });

  it("is a 503 in production when NEXT_PUBLIC_HR_DOCS_URL is unset, and never calls the API", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    signedIn(["HR"]);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_HR_DOCS_URL", "");
    expect((await call(STATE)).status).toBe(503);
    expect(orcaApiRequest).not.toHaveBeenCalled();
    quiet.mockRestore();
  });

  it("gets a code for an HR approver and 303s to the fixed service callback", async () => {
    signedIn(["HR"]);
    orcaApiRequest.mockResolvedValue({ code: CODE, expiresAt: "2026-12-02T12:01:00Z" });
    const res = await call(STATE);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`https://hr-pilot.orca.internal:8443/v1/auth/callback?code=${CODE}&state=${STATE}`);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const [path, init] = orcaApiRequest.mock.calls[0];
    expect(path).toBe("/v1/identity/handoffs");
    expect(JSON.parse(init.body)).toEqual({ audience: "hrdocs", state: STATE });
    expect(init.userToken).toBe("user-token-placeholder");
  });

  it("treats an API 401 as signed out", async () => {
    signedIn(["HR"]);
    orcaApiRequest.mockRejectedValue(new OrcaApiError(401));
    const loc = new URL((await call(STATE)).headers.get("location")!);
    expect(loc.pathname).toBe("/sign-in");
    expect(loc.searchParams.get("callbackUrl")).toBe(`/hr-requests/handoff?state=${STATE}`);
  });

  it("doesn't hand off for someone without HR, or with a malformed state", async () => {
    signedIn(["ADMIN"]);
    expect((await call(STATE)).status).toBe(404);
    signedIn(["HR"]);
    expect(new URL((await call("bad")).headers.get("location")!).search).toBe("?signin=invalid");
    expect(orcaApiRequest).not.toHaveBeenCalled();
  });
});
