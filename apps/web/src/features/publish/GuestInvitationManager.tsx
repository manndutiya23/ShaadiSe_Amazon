import { useCallback, useEffect, useMemo, useState } from "react";
import { useEventContext } from "../../lib/eventContext";
import { downloadCsv } from "../../lib/csv";
import { useApiTarget } from "../../lib/apiTarget";
import { encodeQr, qrSvgPath } from "../../lib/qr";

interface PublishedRevision {
  id: string;
  revisionNumber: number;
  status: string;
  publishedAt?: string;
  assignmentCount?: number;
}
interface RevisionIndex {
  currentPublishedRevisionId: string | null;
  revisions: PublishedRevision[];
}
interface InvitationStatus {
  guestId: string;
  guestName: string;
  status: "active" | "revoked" | "expired";
  expiresAt: string;
  updatedAt: string;
}
interface InvitationList {
  invitations: InvitationStatus[];
  count: number;
}
interface GuestLookupSettings {
  showTableCompanions: boolean;
  version: number;
}
interface IssuedInvitation {
  guestId: string;
  guestName: string;
  guestLinkPath: string;
  expiresAt: string;
}
interface IssueResult {
  issuedCount: number;
  skippedCount: number;
  invitations: IssuedInvitation[];
  skipped: Array<{ guestId: string; guestName?: string; reason: string }>;
  expiresAt: string;
}
interface ApiError {
  error?: { message?: string };
}

async function readJson<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null) as (T & ApiError) | null;
  if (!response.ok || !payload) {
    throw new Error(payload && "error" in payload && payload.error?.message
      ? payload.error.message
      : `Request failed (HTTP ${response.status}).`);
  }
  return payload as T;
}

function absoluteInvitationUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}

export function GuestInvitationManager() {
  const api = useApiTarget();
  const { event } = useEventContext();
  const eventId = event?.eventId ?? "";
  const [loading, setLoading] = useState(true);
  const [issuing, setIssuing] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [revokingGuestId, setRevokingGuestId] = useState<string | null>(null);
  const [published, setPublished] = useState<PublishedRevision | null>(null);
  const [invitationStatuses, setInvitationStatuses] = useState<InvitationStatus[]>([]);
  const [showCompanions, setShowCompanions] = useState(false);
  const [issued, setIssued] = useState<IssuedInvitation[]>([]);
  const [selectedQrGuestId, setSelectedQrGuestId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const isLocalOrigin = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);

  const requestJson = useCallback(async <T,>(path: string, init?: RequestInit) => {
    return readJson<T>(await api.request(path, init));
  }, [api.request]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [revisionIndex, invitations, settings] = await Promise.all([
        requestJson<RevisionIndex>(`/events/${eventId}/revisions`),
        requestJson<InvitationList>(`/events/${eventId}/guest-invitations`),
        requestJson<{ settings: GuestLookupSettings }>(`/events/${eventId}/guest-lookup/settings`),
      ]);
      setPublished(revisionIndex.currentPublishedRevisionId
        ? revisionIndex.revisions.find((revision) => revision.id === revisionIndex.currentPublishedRevisionId && revision.status === "published") ?? null
        : null);
      setInvitationStatuses(invitations.invitations ?? []);
      setShowCompanions(settings.settings.showTableCompanions === true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the live guest invitation settings.");
    } finally {
      setLoading(false);
    }
  }, [eventId, requestJson]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const issue = async (reissue: boolean, guestId?: string) => {
    if (!published || issuing) return;
    const subject = guestId ? invitationStatuses.find((item) => item.guestId === guestId)?.guestName ?? "this guest" : "all active guests";
    if (reissue && !window.confirm(`Reissue invitations for ${subject}? The previous link(s) will stop working immediately.`)) return;
    setIssuing(true);
    setError(null);
    setMessage(null);
    setSelectedQrGuestId(null);
    try {
      const result = await requestJson<IssueResult>(`/events/${eventId}/guest-invitations`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(guestId
          ? { guestIds: [guestId], reissue }
          : reissue ? { reissue: true } : {}),
      });
      setIssued((previous) => {
        const replacements = new Set((result.invitations ?? []).map((item) => item.guestId));
        return [...previous.filter((item) => !replacements.has(item.guestId)), ...(result.invitations ?? [])];
      });
      setMessage(result.issuedCount === 0 && result.skippedCount === 0
        ? "No guests are saved to this AWS event yet. The current Guests editor and CSV preview still use browser-local demo storage; import guests into the AWS event before issuing QR invitations."
        : `${result.issuedCount} link(s) issued; ${result.skippedCount} guest(s) skipped. Links are shown once and cannot be retrieved later.`);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not issue guest invitations.");
    } finally {
      setIssuing(false);
    }
  };

  const revoke = async (invitation: InvitationStatus) => {
    if (revokingGuestId || invitation.status !== "active") return;
    if (!window.confirm(`Revoke the private invitation link for ${invitation.guestName}? Anyone holding the old QR/link will no longer be able to use it.`)) return;
    setRevokingGuestId(invitation.guestId);
    setError(null);
    setMessage(null);
    try {
      await requestJson<{ status: string }>(`/events/${eventId}/guests/${invitation.guestId}/guest-invitation`, {
        method: "DELETE",
      });
      setIssued((previous) => previous.filter((item) => item.guestId !== invitation.guestId));
      setSelectedQrGuestId((current) => current === invitation.guestId ? null : current);
      setMessage(`The invitation for ${invitation.guestName} has been revoked.`);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not revoke the guest invitation.");
    } finally {
      setRevokingGuestId(null);
    }
  };

  const updateCompanionSetting = async (enabled: boolean) => {
    setSavingSettings(true);
    setError(null);
    try {
      const result = await requestJson<{ settings: GuestLookupSettings }>(`/events/${eventId}/guest-lookup/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ showTableCompanions: enabled }),
      });
      setShowCompanions(result.settings.showTableCompanions);
      setMessage(enabled
        ? "Table companion names are now visible in guest lookup."
        : "Table companion names are hidden in guest lookup.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update guest lookup settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const selectedInvitation = issued.find((item) => item.guestId === selectedQrGuestId) ?? null;
  const selectedUrl = selectedInvitation ? absoluteInvitationUrl(selectedInvitation.guestLinkPath) : null;
  const qr = useMemo(() => selectedUrl ? qrSvgPath(encodeQr(selectedUrl)) : null, [selectedUrl]);

  const copyLink = async (invitation: IssuedInvitation) => {
    try {
      await navigator.clipboard.writeText(absoluteInvitationUrl(invitation.guestLinkPath));
      setMessage(`Copied the private invitation link for ${invitation.guestName}.`);
    } catch {
      setError("Clipboard access was blocked by the browser. Open the QR code to share the link another way.");
    }
  };

  const downloadLinks = () => {
    downloadCsv("shaadise-guest-invitation-links.csv", [
      ["Guest", "Private invitation link", "Expires"],
      ...issued.map((item) => [item.guestName, absoluteInvitationUrl(item.guestLinkPath), item.expiresAt]),
    ]);
    setMessage("Downloaded the invitation links. Treat this CSV like a list of private credentials.");
  };

  return (
    <section className="panel guest-invitations">
      <div className="guest-invitations-head">
        <div>
          <p className="eyebrow">Live AWS guest access</p>
          <h3>Private QR invitations</h3>
          <p className="muted small">
            Each active guest receives a different one-time link. The QR opens their own seat; it does not expose the guest list.
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => void refresh()} disabled={loading || issuing}>
          Refresh
        </button>
      </div>

      {loading ? (
        <p className="muted">Loading the published revision and invitation status…</p>
      ) : (
        <>
          {published ? (
            <p className="notice notice-success small">
              Revision {published.revisionNumber} is published{published.publishedAt ? ` · ${new Date(published.publishedAt).toLocaleString()}` : ""}.
              {typeof published.assignmentCount === "number" ? ` ${published.assignmentCount} published assignments.` : ""}
            </p>
          ) : (
            <p className="notice notice-warning small">
              No published AWS seating revision is available yet. Publish a seating revision before issuing guest links.
            </p>
          )}

          <label className="check">
            <input
              type="checkbox"
              checked={showCompanions}
              disabled={!published || savingSettings}
              onChange={(event) => void updateCompanionSetting(event.target.checked)}
            />
            Show the names of guests sharing each table
            {savingSettings && <span className="muted small">Saving…</span>}
          </label>

          <div className="guest-invitations-actions">
            <button type="button" className="btn btn-primary btn-small" disabled={!published || issuing} onClick={() => void issue(false)}>
              {issuing ? "Issuing…" : "Issue links for active guests"}
            </button>
            <button type="button" className="btn btn-ghost btn-small" disabled={!published || issuing} onClick={() => void issue(true)}>
              Reissue all active links
            </button>
            <button type="button" className="btn btn-ghost btn-small" disabled={issued.length === 0} onClick={downloadLinks}>
              Download new links (CSV)
            </button>
          </div>

          <p className="notice notice-warning small">
            QR issuance uses guest records stored in this AWS event. The current Guests editor and CSV review screen still use browser-local demo storage, so those local guests are not automatically available here.
          </p>
          {isLocalOrigin && (
            <p className="notice notice-warning small">
              This app is using a localhost address. QR links will point back to this device and will not open on guests' phones. Use a deployed HTTPS web origin and add it to Terraform's `web_allowed_origins` before sharing invitations.
            </p>
          )}
          <p className="muted small">
            Existing links are not rotated by the first button. Reissue invalidates every previous link. The QR and raw link appear only immediately after issuance; the API will not reveal them again after this page is refreshed.
          </p>

          {message && <p className="notice notice-success small" role="status">{message}</p>}
          {error && <p className="notice notice-error small" role="alert">{error}</p>}

          {issued.length > 0 && (
            <div className="guest-invitation-issued">
              <h4>Newly issued links</h4>
              <div className="guest-table-wrap">
                <table className="guest-table">
                  <thead><tr><th>Guest</th><th>Expires</th><th>Share</th></tr></thead>
                  <tbody>
                    {issued.map((item) => (
                      <tr key={item.guestId}>
                        <td>{item.guestName}</td>
                        <td className="muted">{new Date(item.expiresAt).toLocaleDateString()}</td>
                        <td>
                          <div className="toolbar-group">
                            <button type="button" className="link-button small" onClick={() => setSelectedQrGuestId(selectedQrGuestId === item.guestId ? null : item.guestId)}>
                              {selectedQrGuestId === item.guestId ? "Hide QR" : "Show QR"}
                            </button>
                            <button type="button" className="link-button small" onClick={() => void copyLink(item)}>Copy link</button>
                          </div>
                          {selectedQrGuestId === item.guestId && qr && (
                            <div className="guest-invitation-qr">
                              <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={`Private QR invitation for ${item.guestName}`} shapeRendering="crispEdges">
                                <rect width={qr.size} height={qr.size} fill="#fff" />
                                <path d={qr.path} fill="#000" />
                              </svg>
                              <span className="muted small">For {item.guestName} only</span>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="guest-invitation-status">
            <h4>Previously issued invitations</h4>
            {invitationStatuses.length === 0 ? (
              <p className="muted small">No invitation links have been issued yet.</p>
            ) : (
              <div className="guest-table-wrap">
                <table className="guest-table">
                  <thead><tr><th>Guest</th><th>Status</th><th>Expires</th><th>Actions</th></tr></thead>
                  <tbody>
                    {invitationStatuses.map((item) => (
                      <tr key={item.guestId}>
                        <td>{item.guestName}</td>
                        <td><span className={item.status === "active" ? "badge badge-gold" : "badge"}>{item.status}</span></td>
                        <td className="muted">{new Date(item.expiresAt).toLocaleDateString()}</td>
                        <td>
                          <div className="toolbar-group">
                            <button
                              type="button"
                              className="link-button small"
                              disabled={!published || issuing || revokingGuestId !== null}
                              onClick={() => void issue(true, item.guestId)}
                            >
                              Reissue
                            </button>
                            {item.status === "active" && (
                              <button
                                type="button"
                                className="link-button small text-danger"
                                disabled={revokingGuestId !== null || issuing}
                                onClick={() => void revoke(item)}
                              >
                                {revokingGuestId === item.guestId ? "Revoking…" : "Revoke"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
