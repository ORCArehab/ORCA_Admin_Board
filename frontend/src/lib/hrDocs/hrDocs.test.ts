import { describe, expect, it, vi } from "vitest";
import { canSee, homeFor, sectionForPath } from "@/lib/access";
import { createHrDocsClient } from "./client";
import {
  DEFAULT_HR_DOCS_URL,
  approvePageUrl,
  connectionFromProbe,
  enrollPageUrl,
  handoffCallbackUrl,
  hrDocsServiceBase,
  isValidHandoffToken,
  formatDateTime,
  parseQueue,
  parseServiceBase,
  serviceUrl,
  signInEntryUrl,
} from "./model";

describe("HR document requests: who sees the queue", () => {
  it("is HR only: not Admin without HR, not HIM", () => {
    expect(canSee(["HR"], "hr-requests")).toBe(true);
    expect(canSee(["ADMIN", "HR"], "hr-requests")).toBe(true);
    expect(canSee(["ADMIN"], "hr-requests")).toBe(false);
    expect(canSee(["HIM"], "hr-requests")).toBe(false);
    expect(canSee(["HR_LEAD"], "hr-requests")).toBe(false);
    expect(sectionForPath("/hr-requests")).toBe("hr-requests");
    expect(sectionForPath("/hr-requests/handoff")).toBe("hr-requests");
    expect(homeFor(["HR"])).toBe("/employees");
  });
});

describe("HR document requests: service URLs", () => {
  it("only uses https addresses on the private service", () => {
    expect(parseServiceBase("")).toEqual({ ok: true, baseUrl: DEFAULT_HR_DOCS_URL });
    expect(parseServiceBase("https://hr-pilot.orca.internal:8443/")).toEqual({ ok: true, baseUrl: DEFAULT_HR_DOCS_URL });
    for (const bad of ["http://evil.example", "not a url", "https://h.test/path", "https://h.test/?q=1", "https://u:p@h.test"]) expect(parseServiceBase(bad).ok).toBe(false);
    expect(serviceUrl(DEFAULT_HR_DOCS_URL, "/v1/hr/queue")).toBe("https://hr-pilot.orca.internal:8443/v1/hr/queue");
    expect(() => serviceUrl(DEFAULT_HR_DOCS_URL, "v1")).toThrow();
    expect(formatDateTime("garbage")).toBe("—");
    expect(formatDateTime(null)).toBe("—");
    expect(approvePageUrl(DEFAULT_HR_DOCS_URL, "r 1")).toBe("https://hr-pilot.orca.internal:8443/hr/approve/r%201");
    expect(enrollPageUrl(DEFAULT_HR_DOCS_URL)).toBe("https://hr-pilot.orca.internal:8443/hr/enroll");
    expect(signInEntryUrl(DEFAULT_HR_DOCS_URL, "http://localhost:3001/hr-requests")).toBe(
      "https://hr-pilot.orca.internal:8443/v1/auth/sign-in?return_to=http%3A%2F%2Flocalhost%3A3001%2Fhr-requests&via=admin",
    );
  });

  it("never falls back to the pilot host in production", () => {
    expect(parseServiceBase(undefined, { production: true })).toEqual({ ok: false, error: "NEXT_PUBLIC_HR_DOCS_URL must be set in production." });
    expect(parseServiceBase("https://hrdocs.orcarehab.com:8443", { production: true })).toEqual({ ok: true, baseUrl: "https://hrdocs.orcarehab.com:8443" });
    expect(parseServiceBase(undefined)).toEqual({ ok: true, baseUrl: DEFAULT_HR_DOCS_URL });
    expect(approvePageUrl("https://hrdocs.orcarehab.com:8443", "r1")).toBe("https://hrdocs.orcarehab.com:8443/hr/approve/r1");
  });

  it("reads NODE_ENV for the production rule", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_HR_DOCS_URL", "");
    expect(hrDocsServiceBase().ok).toBe(false);
    vi.stubEnv("NODE_ENV", "development");
    expect(hrDocsServiceBase()).toEqual({ ok: true, baseUrl: DEFAULT_HR_DOCS_URL });
    vi.unstubAllEnvs();
    quiet.mockRestore();
  });

  it("validates handoff state and code and builds the fixed callback", () => {
    const s = "a".repeat(43);
    expect(isValidHandoffToken(s)).toBe(true);
    expect(isValidHandoffToken("a".repeat(44))).toBe(false);
    expect(isValidHandoffToken("a".repeat(42) + "=")).toBe(false);
    expect(handoffCallbackUrl(DEFAULT_HR_DOCS_URL, s, s)).toBe(`https://hr-pilot.orca.internal:8443/v1/auth/callback?code=${s}&state=${s}`);
  });
});

describe("HR document requests: parsing", () => {
  it("reads the queue and drops entries without a request id", () => {
    const items = parseQueue({
      requests: [
        { request_id: "r1", document_id: "d1", document_label: "State license", requester: { person_id: "p", display_name: "Test Person", email: "test@example.test" }, created_at: "2026-12-02T10:00:00Z", status: "pending" },
        { document_id: "no-id" },
      ],
    });
    expect(items).toEqual([
      { requestId: "r1", documentId: "d1", documentLabel: "State license", requesterName: "Test Person", requesterEmail: "test@example.test", createdAt: "2026-12-02T10:00:00Z", status: "pending" },
    ]);
    expect(parseQueue(undefined)).toEqual([]);
  });

  it("maps /v1/me to the page's states, including not-HR and enrolment", () => {
    expect(connectionFromProbe(null, null).kind).toBe("unreachable");
    expect(connectionFromProbe(401, null).kind).toBe("signed-out");
    expect(connectionFromProbe(503, null)).toEqual({ kind: "service-error", status: 503 });
    expect(connectionFromProbe(200, { is_hr: false, roles: [] }).kind).toBe("not-hr");
    expect(connectionFromProbe(200, { is_hr: true, active: false }).kind).toBe("not-hr");
    expect(connectionFromProbe(200, { is_hr: true, display_name: "HR Tester", csrf_token: "c", hr_enrolled: false })).toEqual({ kind: "ready", displayName: "HR Tester", csrfToken: "c", enrolled: false });
    expect(connectionFromProbe(200, { roles: ["HR"], webauthn_enrolled: true })).toMatchObject({ kind: "ready", enrolled: true });
  });
});

describe("HR document requests: every browser request goes to the private service", () => {
  it("probes, lists and denies on hr-pilot.orca.internal with the cookie and CSRF token", async () => {
    const calls: { host: string; method: string; credentials?: RequestCredentials; csrf: boolean }[] = [];
    const client = createHrDocsClient(DEFAULT_HR_DOCS_URL, async (input, init) => {
      const url = new URL(input);
      calls.push({ host: url.host, method: init?.method ?? "GET", credentials: init?.credentials, csrf: !!(init?.headers as Record<string, string> | undefined)?.["X-CSRF-Token"] });
      const body =
        url.pathname === "/v1/me" ? { is_hr: true, csrf_token: "csrf", hr_enrolled: true } : url.pathname === "/v1/hr/queue" ? { requests: [] } : { ok: true };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    expect((await client.probe()).kind).toBe("ready");
    await client.queue();
    await client.deny("r1");
    expect(new Set(calls.map((c) => c.host))).toEqual(new Set(["hr-pilot.orca.internal:8443"]));
    expect(calls.every((c) => c.credentials === "include")).toBe(true);
    expect(calls.find((c) => c.method === "POST")?.csrf).toBe(true);
  });

  it("says unreachable when the VPN is off", async () => {
    const client = createHrDocsClient(DEFAULT_HR_DOCS_URL, async () => {
      throw new TypeError("Failed to fetch");
    });
    expect((await client.probe()).kind).toBe("unreachable");
    await expect(client.queue()).rejects.toThrow(/VPN/);
  });

  it("counts a non-ok /v1/health or a timeout as unreachable", async () => {
    const health502 = createHrDocsClient(DEFAULT_HR_DOCS_URL, async () => new Response("{}", { status: 502 }));
    expect((await health502.probe()).kind).toBe("unreachable");
    const meTimesOut = createHrDocsClient(DEFAULT_HR_DOCS_URL, async (input) => {
      if (input.endsWith("/v1/health")) return new Response("{}", { status: 200 });
      throw new DOMException("aborted", "AbortError");
    });
    expect((await meTimesOut.probe()).kind).toBe("unreachable");
  });

  it("never denies without a CSRF token: re-probes once, then asks to sign in again", async () => {
    const posts: string[] = [];
    const client = createHrDocsClient(DEFAULT_HR_DOCS_URL, async (input, init) => {
      const path = new URL(input).pathname;
      if (init?.method === "POST") posts.push(path);
      if (path === "/v1/me") return new Response(JSON.stringify({ error: "not_signed_in" }), { status: 401 });
      return new Response("{}", { status: 200 });
    });
    await expect(client.deny("r1")).rejects.toMatchObject({ status: 401, message: /Sign in again/ });
    expect(posts).toEqual([]);
  });

  it("keeps the CSRF token when a later probe merely fails, and reports a 401 action as 401", async () => {
    let up = true;
    let denyStatus = 200;
    const headers: Record<string, string>[] = [];
    const client = createHrDocsClient(DEFAULT_HR_DOCS_URL, async (input, init) => {
      const path = new URL(input).pathname;
      if (!up && path === "/v1/health") throw new TypeError("Failed to fetch");
      if (init?.method === "POST") {
        headers.push((init.headers as Record<string, string>) ?? {});
        return new Response("{}", { status: denyStatus });
      }
      return new Response(JSON.stringify(path === "/v1/me" ? { is_hr: true, csrf_token: "c" } : { ok: true }), { status: 200 });
    });
    await client.probe();
    up = false;
    await client.probe();
    up = true;
    await client.deny("r1");
    expect(headers[0]["X-CSRF-Token"]).toBe("c");
    denyStatus = 401;
    await expect(client.deny("r2")).rejects.toMatchObject({ status: 401 });
  });
});

describe("parseActivity", () => {
  it("keeps known events in order and drops unknown or malformed ones", async () => {
    const { parseActivity } = await import("./model");
    const a = parseActivity({
      events: [
        { at: "2026-12-07T23:04:37Z", type: "viewed", document_label: "License.pdf", request_id: "r2", by: null },
        { at: "2026-12-07T23:04:25Z", type: "approved", document_label: "License.pdf", request_id: "r2", by: "Brian Yamada" },
        { at: "2026-12-07T23:00:00Z", type: "deleted_everything", document_label: "x" },
        "garbage",
        { at: "2026-12-07T22:46:23Z", type: "uploaded" },
      ],
      truncated: true,
    });
    expect(a.truncated).toBe(true);
    expect(a.events.map((e) => e.type)).toEqual(["viewed", "approved", "uploaded"]);
    expect(a.events[1]!.by).toBe("Brian Yamada");
    expect(a.events[2]!.documentLabel).toBe("Document");
  });

  it("treats a non-object body as no activity", async () => {
    const { parseActivity } = await import("./model");
    expect(parseActivity(null)).toEqual({ events: [], truncated: false });
  });
});
