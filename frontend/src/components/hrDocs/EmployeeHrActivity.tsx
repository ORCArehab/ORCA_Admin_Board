"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProfileSection } from "@/components/org/ProfileParts";
import { useRoles } from "@/components/RolesProvider";
import { canSee } from "@/lib/access";
import { createHrDocsClient, HrDocsError } from "@/lib/hrDocs/client";
import { ACTIVITY_LABELS, formatDateTime, hrDocsServiceBase, isHrDocsEnabled, signInEntryUrl, type Activity, type Connection } from "@/lib/hrDocs/model";

/**
 * An employee's HR documents activity (uploads, requests to view, HR decisions, views), on their
 * Employees page. HR only, and only where HR documents is switched on. Like the HR requests page it
 * runs in the browser against the private service on ORCA's office server (VPN only); the service
 * re-checks the HR role and records the lookup in its audit log.
 */
export function EmployeeHrActivity({ personId, staffId }: { personId: string | null; staffId: string }) {
  const roles = useRoles();
  if (!isHrDocsEnabled() || !canSee(roles, "hr-requests")) return null;
  return (
    <ProfileSection title="HR document activity">
      {personId ? <ActivityBody personId={personId} staffId={staffId} /> : <p className="profile-note">No sign-in account is linked to this employee, so there is no HR documents activity.</p>}
    </ProfileSection>
  );
}

function ActivityBody({ personId, staffId }: { personId: string; staffId: string }) {
  const base = useMemo(() => hrDocsServiceBase(), []);
  const client = useMemo(() => (base.ok ? createHrDocsClient(base.baseUrl) : null), [base]);
  const [connection, setConnection] = useState<Connection>({ kind: "checking" });
  const [activity, setActivity] = useState<Activity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!client) return;
    const mine = ++seq.current;
    const c = await client.probe();
    if (mine !== seq.current) return;
    setError(null);
    setConnection(c);
    if (c.kind !== "ready") return setActivity(null);
    try {
      const a = await client.activity(personId);
      if (mine === seq.current) setActivity(a);
    } catch (e) {
      if (mine !== seq.current) return;
      if (e instanceof HrDocsError && e.status === 401) return setConnection({ kind: "signed-out" });
      setError(e instanceof HrDocsError ? e.message : "The activity couldn't be loaded.");
    }
  }, [client, personId]);

  useEffect(() => {
    // Deferred a tick so no state is set synchronously inside the effect.
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  if (!base.ok) return <p className="profile-note">HR documents isn&apos;t configured correctly. Tell IT.</p>;
  const retry = (
    <button type="button" className="button" onClick={() => void load()}>
      Try again
    </button>
  );
  const returnTo = typeof window === "undefined" ? "" : `${window.location.origin}/employees/${encodeURIComponent(staffId)}`;

  switch (connection.kind) {
    case "checking":
      return <p className="profile-note">Connecting to the HR documents service…</p>;
    case "unreachable":
      return (
        <>
          <p className="profile-note">Can&apos;t reach the HR documents service. It&apos;s only available on the ORCA VPN: turn it on and try again.</p>
          {retry}
        </>
      );
    case "refused":
      return <p className="profile-note">The HR documents service doesn&apos;t accept requests from this address. Use admin.orcarehab.com, or tell IT.</p>;
    case "service-error":
      return (
        <>
          <p className="profile-note">The HR documents service had a problem ({connection.status}). Try again in a moment.</p>
          {retry}
        </>
      );
    case "signed-out":
      return (
        <>
          <p className="profile-note">Sign in to HR documents to see this employee&apos;s activity.</p>
          <a className="button button-primary-sm" href={signInEntryUrl(base.baseUrl, returnTo)}>
            Sign in to HR documents
          </a>
        </>
      );
    case "not-hr":
      return <p className="profile-note">The HR documents service doesn&apos;t list you as HR right now.</p>;
    case "ready":
      break;
  }
  if (error)
    return (
      <>
        <p className="profile-note" role="alert">
          {error}
        </p>
        {retry}
      </>
    );
  if (!activity) return <p className="profile-note">Loading…</p>;
  if (activity.events.length === 0) return <p className="profile-note">No HR documents activity yet.</p>;
  return (
    <>
      <div className="table-wrap">
      <table className="table" data-testid="hr-activity">
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">What</th>
            <th scope="col">Document</th>
            <th scope="col">By</th>
          </tr>
        </thead>
        <tbody>
          {activity.events.map((e, i) => (
            <tr key={`${e.at}-${e.type}-${e.requestId ?? i}`}>
              <td>{formatDateTime(e.at)}</td>
              <td>{ACTIVITY_LABELS[e.type]}</td>
              <td>{e.documentLabel}</td>
              <td>{e.by ?? (e.type === "uploaded" || e.type === "requested" || e.type === "viewed" ? "Employee" : "—")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {activity.truncated && <p className="profile-note">Showing the most recent 200 events.</p>}
    </>
  );
}
