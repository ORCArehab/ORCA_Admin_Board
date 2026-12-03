"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createHrDocsClient, HrDocsError } from "@/lib/hrDocs/client";
import { approvePageUrl, enrollPageUrl, signInEntryUrl, type Connection, type QueueItem } from "@/lib/hrDocs/model";
import { PageHeader, Section } from "@/components/ui";

const QUEUE_POLL_MS = 15_000;

function formatWhen(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" });
}

/**
 * HR document requests (pilot). Runs entirely in the browser against the private service on ORCA's
 * office server (VPN only). Approving opens the service's own page, where the YubiKey ceremony
 * runs on the service's origin (its WebAuthn RP ID); this page refreshes when you come back.
 */
export function HrRequestsScreen({ baseUrl, signInNotice }: { baseUrl: string; signInNotice: string | null }) {
  const client = useMemo(() => createHrDocsClient(baseUrl), [baseUrl]);
  const [connection, setConnection] = useState<Connection>({ kind: "checking" });
  const [items, setItems] = useState<QueueItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denying, setDenying] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const c = await client.probe();
    setConnection(c);
    if (c.kind !== "ready") {
      setItems(null);
      return;
    }
    try {
      setItems(await client.queue());
      setError(null);
    } catch (e) {
      setError(e instanceof HrDocsError ? e.message : "The queue couldn't be loaded.");
    }
  }, [client]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    const t = setInterval(() => void refresh(), QUEUE_POLL_MS);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(t);
    };
  }, [refresh]);

  const host = new URL(baseUrl).host;
  const returnTo = typeof window === "undefined" ? "" : `${window.location.origin}/hr-requests`;
  const retry = (
    <button type="button" className="button" onClick={() => void refresh()} data-testid="hrq-retry">
      Check again
    </button>
  );

  return (
    <>
      <PageHeader
        title="HR document requests"
        description="Employees' requests to view their own HR documents. Approving needs your YubiKey and opens a 5-minute viewing window for that employee only. Pilot: VPN only."
      />
      {signInNotice && <div className="notice">{signInNotice}</div>}

      <div className="panel hrq-connection" data-testid="hrq-connection" data-state={connection.kind} aria-live="polite">
        {connection.kind === "checking" && <p className="muted">Connecting to the HR documents service…</p>}
        {connection.kind === "unreachable" && (
          <>
            <h2>Not connected to the ORCA VPN</h2>
            <p>
              The HR documents service runs on ORCA&apos;s office server ({host}) and is reachable only over the ORCA VPN
              (WireGuard). Turn the VPN on and check again. If the VPN is on, this computer may not trust the office
              server&apos;s certificate yet.
            </p>
            {retry}
          </>
        )}
        {connection.kind === "refused" && (
          <>
            <h2>The HR documents service refused this page</h2>
            <p>The service answered but doesn&apos;t accept requests from this address. That&apos;s a setup problem: tell IT.</p>
            {retry}
          </>
        )}
        {connection.kind === "signed-out" && (
          <>
            <h2>Connected. Sign in to HR documents to continue.</h2>
            <p>You&apos;ll go through ORCA Admin&apos;s sign-in and come back here.</p>
            <a className="button button-primary-sm" href={signInEntryUrl(baseUrl, returnTo)} data-testid="hrq-signin">
              Sign in to HR documents
            </a>
          </>
        )}
        {connection.kind === "not-hr" && (
          <>
            <h2>HR only</h2>
            <p>The HR documents service doesn&apos;t list you as HR right now, so you can&apos;t see or approve requests.</p>
          </>
        )}
        {connection.kind === "ready" && (
          <p className="muted">
            Connected over the VPN{connection.displayName ? ` as ${connection.displayName}` : ""}.{" "}
            {connection.enrolled ? "Your YubiKey is enrolled." : null}
          </p>
        )}
      </div>

      {connection.kind === "ready" && !connection.enrolled && (
        <div className="panel hrq-enroll" data-testid="hrq-enroll-panel">
          <h2>Enrol your YubiKey first</h2>
          <p>
            Approvals are signed with your YubiKey. Enrolment happens on the HR documents service&apos;s own page (security
            keys only work there). Come back to this tab when you&apos;re done.
          </p>
          <a className="button button-primary-sm" href={enrollPageUrl(baseUrl)} target="_blank" rel="noopener" data-testid="hrq-enroll">
            Enrol YubiKey
          </a>
        </div>
      )}

      {connection.kind === "ready" && (
        <Section title="Waiting for approval" aside={<span className="table-count">{items ? `${items.length} pending` : ""}</span>}>
          {error && <div className="notice">{error}</div>}
          {items === null && !error ? (
            <p className="muted">Loading…</p>
          ) : items && items.length === 0 ? (
            <p className="muted" data-testid="hrq-empty">
              No requests waiting.
            </p>
          ) : items ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Document</th>
                    <th>Requested</th>
                    <th className="align-right">Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.requestId} data-testid="hrq-row" data-request-id={item.requestId}>
                      <td>
                        {item.requesterName}
                        {item.requesterEmail && item.requesterEmail !== item.requesterName && <div className="muted">{item.requesterEmail}</div>}
                      </td>
                      <td>{item.documentLabel}</td>
                      <td>{formatWhen(item.createdAt)}</td>
                      <td className="align-right">
                        <span className="hrq-actions">
                          {connection.enrolled ? (
                            <a
                              className="button button-primary-sm"
                              href={approvePageUrl(baseUrl, item.requestId)}
                              target="_blank"
                              rel="noopener"
                              data-testid="hrq-approve"
                            >
                              Approve with YubiKey
                            </a>
                          ) : (
                            <span className="muted">Enrol a YubiKey to approve</span>
                          )}
                          <button
                            type="button"
                            className="button button-danger"
                            disabled={denying === item.requestId}
                            data-testid="hrq-deny"
                            onClick={async () => {
                              if (!window.confirm(`Deny ${item.requesterName}'s request to view "${item.documentLabel}"?`)) return;
                              setDenying(item.requestId);
                              try {
                                await client.deny(item.requestId);
                                await refresh();
                              } catch (e) {
                                setError(e instanceof HrDocsError ? e.message : "Deny didn't go through.");
                              } finally {
                                setDenying(null);
                              }
                            }}
                          >
                            Deny
                          </button>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <p className="section-note">
            Approve opens the HR documents service in a new tab, where you touch your YubiKey. This list refreshes when you
            return. Each approval allows one 5-minute view by the employee who asked.
          </p>
        </Section>
      )}
    </>
  );
}
