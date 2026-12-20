import { useMemo, useState } from "react";
import type { SectionId } from "../../components/AppShell";
import { downloadCsv } from "../../lib/csv";
import { encodeQr, qrSvgPath } from "../../lib/qr";
import { useApiTarget } from "../../lib/apiTarget";
import { useEventContext } from "../../lib/eventContext";
import { GuestInvitationManager } from "./GuestInvitationManager";
import { useRevisions, type PlanRevision } from "./revisionStore";

const STATUS_LABEL: Record<PlanRevision["status"], string> = {
  draft: "Draft", review: "In review", publishing: "Publishing", published: "Published", superseded: "Superseded", abandoned: "Replaced",
};

export function lookupUrl(): string {
  return `${window.location.origin}${window.location.pathname}#/find`;
}

export function PublishPage({ onNavigate, onOpenLookup }: { onNavigate: (s: SectionId) => void; onOpenLookup: () => void }) {
  const api = useApiTarget();
  const aws = api.mode === "aws";
  const isOwner = useEventContext().event?.role === "owner";
  const {
    revisions, published, inReview, checks, canSubmit, showCompanions, submitForReview, returnToDraft, publish, rollbackTo, canRollback, setShowCompanions,
    reviewReport, activeDraft, busy, historyError,
  } = useRevisions();
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [ackWarnings, setAckWarnings] = useState(false);
  const url = lookupUrl();
  const qr = useMemo(() => qrSvgPath(encodeQr(url)), [url]);
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);

  const act = async (work: Promise<string | null>, success: string) => setMessage((await work) ?? success);
  const blocking = checks.filter((c) => !c.ok && c.severity === "block");
  const reviewWarnings = reviewReport?.warnings ?? 0;
  const showHistory = !aws || isOwner;

  return (
    <div className="seating-page publish-page">
      <header className="seating-header">
        <div>
          <p className="eyebrow">Review, publish and share</p>
          <h2>Guest experience</h2>
          <p className="muted">
            {aws
              ? "Draft → review → published, saved on the AWS API. A published revision never changes: new edits start a new draft, and rolling back makes a new draft from an earlier revision. Guests only ever see the published revision."
              : "Draft → review → published. A published revision never changes: new edits become a new revision, and you can roll back by publishing an earlier one again. Guests only ever see the published revision."}
          </p>
        </div>
        <div className="seating-actions">
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate("seating")}>Back to the planner</button>
        </div>
      </header>
      {message && <p className="notice small" role="status">{message}</p>}

      <section className="panel publish-checks">
        <div className="seating-section-heading">
          <div>
            <p className="eyebrow">
              {aws ? (activeDraft ? `Draft revision ${activeDraft.revisionNumber} · ${STATUS_LABEL[activeDraft.status]}` : "No draft on the API yet") : "Current draft"}
            </p>
            <h3>{reviewReport ? "AWS API review" : "Checks before review"}</h3>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canSubmit || busy}
            onClick={() => void act(submitForReview(), aws ? "The AWS API reviewed the draft and found no blockers. It is now in review." : "Draft submitted for review as a new revision.")}
          >
            {busy ? "Working…" : "Submit for review"}
          </button>
        </div>
        <ul className="check-list">
          {checks.map((c) => (
            <li key={c.id} className={c.ok ? "ok" : c.severity === "block" ? "block" : "warn"}>
              <span aria-hidden="true">{c.ok ? "✓" : c.severity === "block" ? "✕" : "!"}</span>
              <span>{c.message}</span>
            </li>
          ))}
        </ul>
        {blocking.length > 0 && <p className="muted small">Fix the items marked ✕ in the Seating planner first. Items marked ! are allowed but worth a look.</p>}
        {aws && !reviewReport && (
          <p className="muted small">These are quick checks in this browser. Submitting asks the AWS API to review the saved draft; its report then replaces this list.</p>
        )}
      </section>

      {inReview && (
        <section className="panel publish-review">
          <div className="seating-section-heading">
            <div>
              <p className="eyebrow">In review</p>
              <h3>Revision {inReview.revision.revisionNumber} · {inReview.revision.assignmentCount} seated guests</h3>
              <p className="muted small">Made {new Date(inReview.revision.createdAt).toLocaleString()}. Check it in Exports (draft PDFs) before publishing.</p>
            </div>
            <div className="seating-actions">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                disabled={busy}
                onClick={() => void act(returnToDraft(inReview.revision.id), "Sent back. Keep editing in the planner and submit again.")}
              >
                Send back to draft
              </button>
              {(!aws || isOwner) && (
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  disabled={busy || (aws && reviewWarnings > 0 && !ackWarnings)}
                  onClick={() => void act(publish(inReview.revision.id, ackWarnings), `Revision ${inReview.revision.revisionNumber} is published. Guests can look up their seats.`)}
                >
                  Publish
                </button>
              )}
            </div>
          </div>
          {aws && isOwner && reviewWarnings > 0 && (
            <label className="check">
              <input type="checkbox" checked={ackWarnings} onChange={(e) => setAckWarnings(e.target.checked)} />
              I have read the {reviewWarnings} review warning{reviewWarnings === 1 ? "" : "s"} above and want to publish anyway
            </label>
          )}
          {aws && !isOwner && <p className="muted small">The event owner publishes. You can send the plan back to draft if it needs changes.</p>}
        </section>
      )}

      {aws ? (
        <>
          <section className="panel">
            <p className="eyebrow">Published plan</p>
            {published ? (
              <h3 className="section-title">Revision {published.revision.revisionNumber} is live · {published.snapshot.assignments.length} seated guests</h3>
            ) : (
              <h3 className="section-title">Nothing published yet</h3>
            )}
          </section>
          {isOwner ? <GuestInvitationManager key={published?.revision.id ?? "none"} /> : <p className="notice">You coordinate this event. Publishing and guest links are owner-only, so the owner issues them.</p>}
        </>
      ) : (
        <section className="panel publish-share">
          <div className="share-copy">
            <p className="eyebrow">Guest lookup</p>
            {published ? (
              <>
                <h3>Revision {published.revision.revisionNumber} is live</h3>
                <p className="muted small">Published {new Date(published.revision.publishedAt ?? published.revision.createdAt).toLocaleString()} · {published.snapshot.assignments.length} seated guests.</p>
                <p className="muted">Guests open the link or scan the code, then enter their name and the invitation code. No account or app.</p>
                <div className="share-link">
                  <code>{url}</code>
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => { void navigator.clipboard?.writeText(url).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy link"}</button>
                  <button type="button" className="btn btn-primary btn-small" onClick={onOpenLookup}>Open guest view</button>
                </div>
                <label className="check">
                  <input type="checkbox" checked={showCompanions} onChange={(e) => setShowCompanions(e.target.checked)} />
                  Show guests who else is at their table
                </label>
                <div className="share-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => downloadCsv(`shaadise-invitation-codes-revision-${published.revision.revisionNumber}.csv`, [
                      ["Name", "Family group", "Invitation code", "Lookup link"],
                      ...[...published.snapshot.guests].sort((a, b) => a.fullName.localeCompare(b.fullName)).map((g) => [g.fullName, g.familyGroupId, g.accessCode, url]),
                    ])}
                  >
                    Download invitation codes (CSV)
                  </button>
                </div>
                {isLocal && <p className="notice notice-warning small">This app is running on localhost, so the link and QR code only open on this computer. They work for phones once the web app is deployed.</p>}
                <p className="muted small">Demo: lookup reads the published plan from this browser. Live lookup through the API is not connected yet.</p>
              </>
            ) : (
              <>
                <h3>Nothing published yet</h3>
                <p className="muted">Submit the draft for review, then publish it. The QR code and link will then show guests their seats.</p>
              </>
            )}
          </div>
          <figure className={`qr ${published ? "" : "qr-off"}`}>
            <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={`QR code for ${url}`} shapeRendering="crispEdges">
              <rect width={qr.size} height={qr.size} fill="#fff" />
              <path d={qr.path} fill="#000" />
            </svg>
            <figcaption className="muted small">{published ? "Scan to find your seat" : "Available after publishing"}</figcaption>
          </figure>
        </section>
      )}

      {showHistory && (
        <section className="panel">
          <p className="eyebrow">History</p>
          <h3 className="section-title">Revisions</h3>
          {historyError && <p className="notice notice-error small" role="alert">{historyError}</p>}
          {aws && <p className="muted small">Rolling back makes a new draft from that revision and replaces the current draft, if there is one.</p>}
          {revisions.length === 0 ? (
            <p className="muted">No revisions yet.</p>
          ) : (
            <div className="guest-table-wrap">
              <table className="guest-table">
                <thead><tr><th>Revision</th><th>Status</th><th>Created</th><th>Published</th><th>Based on</th><th>Seated</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
                <tbody>
                  {revisions.map((r) => {
                    const base = r.basedOnRevisionId ? revisions.find((x) => x.id === r.basedOnRevisionId) : undefined;
                    return (
                      <tr key={r.id}>
                        <td className="tabular">{r.revisionNumber}</td>
                        <td><span className={`badge ${r.status === "published" ? "badge-gold" : ""}`}>{STATUS_LABEL[r.status]}</span></td>
                        <td className="muted">{new Date(r.createdAt).toLocaleString()}</td>
                        <td className="muted">{r.publishedAt ? new Date(r.publishedAt).toLocaleString() : "—"}</td>
                        <td className="muted">{base ? `Revision ${base.revisionNumber}` : "—"}</td>
                        <td className="tabular">{r.assignmentCount ?? "—"}</td>
                        <td>
                          {canRollback(r.id) && (
                            <button
                              type="button"
                              className="link-button small"
                              disabled={busy}
                              onClick={() => void act(rollbackTo(r.id), aws
                                ? `Revision ${r.revisionNumber}'s seating is now a new draft. Submit it for review, then publish it.`
                                : `Published a new revision with the seating from revision ${r.revisionNumber}. The planner now starts from it too.`)}
                            >
                              Roll back to this
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
