import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const orcaApiRequest = vi.fn();
vi.mock("@/lib/orcaApi", () => {
  class OrcaApiError extends Error {
    constructor(readonly status: number) {
      super(String(status));
    }
  }
  return { OrcaApiError, isOrcaApiConfigured: () => true, orcaApiRequest: (...a: unknown[]) => orcaApiRequest(...a) };
});

const { signInWithPilot, pilotGate } = await import("./session");

const person = { id: "p-hr", email: "hr.approver@hrpilot.test", name: "HR Approver", imageUrl: null, active: true, roles: ["HR"], createdAt: "2026-12-02T00:00:00Z" };

describe("signInWithPilot", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("HRDOCS_PILOT_SIGNIN", "true");
    vi.stubEnv("ORCA_API_URL", "http://127.0.0.1:8081");
    orcaApiRequest.mockReset().mockResolvedValue({ person, token: "t", expiresAt: "2026-12-02T08:00:00Z" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("signs a synthetic person in through the pilot API's dev sessions route", async () => {
    const outcome = await signInWithPilot(" HR.Approver@hrpilot.test ");
    expect(outcome).toMatchObject({ ok: true, user: { id: "p-hr", email: "hr.approver@hrpilot.test", roles: ["HR"] } });
    const [path, init] = orcaApiRequest.mock.calls[0];
    expect(path).toBe("/dev/identity/sessions");
    expect(JSON.parse(init.body)).toEqual({ email: "hr.approver@hrpilot.test" });
  });

  it("never calls the API for a non-pilot email", async () => {
    expect((await signInWithPilot("someone@orcarehab.com")).ok).toBe(false);
    expect(orcaApiRequest).not.toHaveBeenCalled();
  });

  it("is off in production and without the flag or a loopback API", async () => {
    for (const [name, value] of [["NODE_ENV", "production"], ["HRDOCS_PILOT_SIGNIN", ""], ["ORCA_API_URL", "https://orca-careers-api.a.run.app"]] as const) {
      vi.stubEnv(name, value);
      expect(pilotGate().enabled).toBe(false);
      expect((await signInWithPilot("hr.approver@hrpilot.test")).ok).toBe(false);
      vi.unstubAllEnvs();
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("HRDOCS_PILOT_SIGNIN", "true");
      vi.stubEnv("ORCA_API_URL", "http://127.0.0.1:8081");
    }
    expect(orcaApiRequest).not.toHaveBeenCalled();
  });

  it("refuses a synthetic employee without an Admin, HR or HIM role", async () => {
    orcaApiRequest.mockResolvedValue({ person: { ...person, roles: [] }, token: "t", expiresAt: "x" });
    expect(await signInWithPilot("hr.approver@hrpilot.test")).toEqual({ ok: false, reason: "not-admin" });
  });

  it("refuses if the API answers for someone outside the pilot domain", async () => {
    orcaApiRequest.mockResolvedValue({ person: { ...person, email: "real@orcarehab.com" }, token: "t", expiresAt: "x" });
    expect((await signInWithPilot("hr.approver@hrpilot.test")).ok).toBe(false);
  });
});
