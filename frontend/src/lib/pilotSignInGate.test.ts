import { describe, expect, it } from "vitest";
import { assertNoPilotInProductionBuild, isLoopbackHttpUrl, isPilotEmail, pilotSignInGate } from "./pilotSignInGate";

const VAR = "ORCA_API_URL";
const ok = { NODE_ENV: "development", HRDOCS_PILOT_SIGNIN: "true", [VAR]: "http://127.0.0.1:8081" };

describe("HR docs pilot sign-in gate", () => {
  it("is on only when every condition holds", () => {
    expect(pilotSignInGate(ok, VAR)).toEqual({ enabled: true, emailDomain: "hrpilot.test" });
    expect(pilotSignInGate({ ...ok, NODE_ENV: undefined }, VAR).enabled).toBe(true);
  });

  it("is off in a production build, whatever else is set", () => {
    expect(pilotSignInGate({ ...ok, NODE_ENV: "production" }, VAR)).toEqual({ enabled: false, reason: "production build" });
  });

  it("is off on Vercel", () => {
    expect(pilotSignInGate({ ...ok, VERCEL: "1" }, VAR).enabled).toBe(false);
    expect(pilotSignInGate({ ...ok, VERCEL_ENV: "preview" }, VAR).enabled).toBe(false);
  });

  it("needs the explicit flag, exactly 'true'", () => {
    expect(pilotSignInGate({ ...ok, HRDOCS_PILOT_SIGNIN: undefined }, VAR).enabled).toBe(false);
    expect(pilotSignInGate({ ...ok, HRDOCS_PILOT_SIGNIN: "1" }, VAR).enabled).toBe(false);
    expect(pilotSignInGate({ ...ok, HRDOCS_PILOT_SIGNIN: "TRUE" }, VAR).enabled).toBe(false);
  });

  it("needs a plain-http loopback API (the pilot Backend on this Mac), never a deployed one", () => {
    for (const url of [undefined, "", "https://orca-careers-api-xyz.a.run.app", "http://10.66.0.1:8080", "https://127.0.0.1:8081", "http://127.0.0.1.evil.example", "http://localhost.evil.example:8081"]) {
      expect(pilotSignInGate({ ...ok, [VAR]: url }, VAR).enabled).toBe(false);
    }
    expect(isLoopbackHttpUrl("http://localhost:8081")).toBe(true);
    expect(isLoopbackHttpUrl("http://[::1]:8081")).toBe(true);
  });

  it("only allows a .test email domain", () => {
    expect(pilotSignInGate({ ...ok, HRDOCS_PILOT_EMAIL_DOMAIN: "orcarehab.com" }, VAR).enabled).toBe(false);
    expect(pilotSignInGate({ ...ok, HRDOCS_PILOT_EMAIL_DOMAIN: "test" }, VAR).enabled).toBe(false);
    expect(pilotSignInGate({ ...ok, HRDOCS_PILOT_EMAIL_DOMAIN: "other.test" }, VAR)).toEqual({ enabled: true, emailDomain: "other.test" });
  });

  it("accepts only emails on the pilot domain", () => {
    const gate = pilotSignInGate(ok, VAR);
    expect(isPilotEmail(gate, "employee.a@hrpilot.test")).toBe(true);
    expect(isPilotEmail(gate, "Employee.A@HRPILOT.test")).toBe(true);
    for (const email of ["someone@orcarehab.com", "a@hrpilot.test.evil.com", "a@evil.hrpilot.test", "a@b@hrpilot.test", "@hrpilot.test", "a hrpilot.test", "", null, 42]) {
      expect(isPilotEmail(gate, email)).toBe(false);
    }
    expect(isPilotEmail(pilotSignInGate({ ...ok, NODE_ENV: "production" }, VAR), "employee.a@hrpilot.test")).toBe(false);
  });

  it("fails a production build that has the flag set", () => {
    expect(() => assertNoPilotInProductionBuild({ NODE_ENV: "production", HRDOCS_PILOT_SIGNIN: "true" })).toThrow(/production build/);
    expect(() => assertNoPilotInProductionBuild({ NODE_ENV: "production", HRDOCS_PILOT_SIGNIN: "false" })).toThrow();
    expect(() => assertNoPilotInProductionBuild({ NODE_ENV: "production" })).not.toThrow();
    expect(() => assertNoPilotInProductionBuild({ NODE_ENV: "development", HRDOCS_PILOT_SIGNIN: "true" })).not.toThrow();
  });
});
