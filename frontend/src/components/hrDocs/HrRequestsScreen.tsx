"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createHrDocsClient, HrDocsError } from "@/lib/hrDocs/client";
import { approvePageUrl, enrollPageUrl, formatDateTime, signInEntryUrl, type Connection, type QueueItem } from "@/lib/hrDocs/model";
import { PageHeader, Section } from "@/components/ui";

const QUEUE_POLL_MS = 15_000;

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

  // Each refresh gets a sequence number; only the latest may write state. Background refreshes are
  // skipped while one is in flight; refreshes after an action ("force") supersede it.
  const seq = useRef(0);
  const inFlight = useRef(false);

  const signedOut = useCallback(() => {
    seq.current += 1;
    inFlight.current = false;
    setConnection({ kind: "signed-out" });
    setItems(null);
  }, []);

  const refresh = useCallback(
    async (force = false) => {
      if (inFlight.current && !force) return;
      const mine = ++seq.current;
      inFlight.current = true;
      try {
        const c = await client.probe();
        if (mine !== seq.current) return;
        setConnection(c);
        if (c.kind !== "ready") {
          setItems(null);
          return;
        }
        try {
          const queue = await client.queue();
          if (mine !== seq.current) return;
          setItems(queue);
          setError(null);
        } catch (e) {
          if (mine !== seq.current) return;
          if (e instanceof HrDocsError && e.status === 401) return signedOut();
          setError(e instanceof HrDocsError ? e.message : "The queue couldn't be loaded.");
        }
      } finally {
        if (mine === seq.current) inFlight.current = false;
      }
    },
    [client, signedOut],
  );

  useEffect(() => {
    void refresh(true);
    const onFocus = () => void refresh();
    const onVisible = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    const t = setInterval(() => {
      if (!document.hidden) void refresh();
    }, QUEUE_POLL_MS);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(t);
    };
  }, [refresh]);

  const returnTo = typeof window === "undefined" ? "" : `${window.location.origin}/hr-requests`;
  const retry = (
    <button type="button" className="button" onClick={() => void refresh(true)} data-testid="hrq-retry">
      Check again
    </button>
  );

  return (
    <div className="hrq">
      <PageHeader
        title="HR document requests"
        description="Employees' requests to view their own HR documents. Approving needs your YubiKey and opens a 5-minute viewing window for that employee only. Pilot: VPN only."
      />
      {signInNotice && <div className="notice">{signInNotice}</div>}

      <div className="panel hrq-connection" data-testid="hrq-connection" data-state={connection.kind} aria-live="polite">
        {connection.kind === "checking" && <p className="muted">Connecting to the HR documents service…</p>}
        {connection.kind === "unreachable" && (
          <>
            <h2>Can&apos;t reach the HR documents service</h2>
            <p>Can&apos;t reach the HR documents service: VPN off, or this device doesn&apos;t trust it yet. Ask IT if the VPN is on.</p>
            {retry}
          </>
        )}
        {connection.kind === "service-error" && (
          <>
            <h2>The HR documents service had a problem</h2>
            <p>
              You&apos;re connected, but the service answered with an error ({connection.status}). Try again in a moment; if it
              keeps happening, tell IT.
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
                      <td>{formatDateTime(item.createdAt)}</td>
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
                                await refresh(true);
                              } catch (e) {
                                if (e instanceof HrDocsError && e.status === 401) return signedOut();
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
    </div>
  );
}

/** Shown instead of the queue when NEXT_PUBLIC_HR_DOCS_URL is set but invalid. */
export function HrDocsConfigError({ message }: { message: string }) {
  return (
    <div className="hrq">
      <PageHeader title="HR document requests" />
      <div className="panel hrq-connection" data-testid="hrq-config-error" role="alert">
        <h2>HR documents isn&apos;t set up correctly</h2>
        <p>{message} This is a setup problem: tell IT.</p>
      </div>
    </div>
  );
}
