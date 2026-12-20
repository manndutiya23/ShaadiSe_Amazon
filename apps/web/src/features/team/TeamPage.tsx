import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useApiTarget } from "../../lib/apiTarget";
import { useEventContext } from "../../lib/eventContext";

type TeamMember = {
  id: string;
  email: string;
  role: "coordinator";
  status: "active" | "revoked";
  invitedAt: string;
};
type ApiError = { error?: { message?: string } };
function message(payload: unknown, fallback: string): string {
  if (typeof payload === "object" && payload !== null && "error" in payload) {
    const error = (payload as ApiError).error;
    if (error && typeof error.message === "string") return error.message;
  }
  return fallback;
}

export function TeamPage() {
  const api = useApiTarget();
  const { event } = useEventContext();
  const eventId = event?.eventId ?? "";
  const isOwner = event?.role === "owner";
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (api.mode !== "aws" || !api.userSub || !isOwner) return;
    setLoading(true);
    setError(null);
    try {
      const response = await api.request(`/events/${encodeURIComponent(eventId)}/members`, { headers: { Accept: "application/json" } });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(message(payload, `Could not load team members (HTTP ${response.status}).`));
      const list = payload && typeof payload === "object" && "members" in payload ? (payload as { members?: unknown }).members : [];
      setMembers(Array.isArray(list) ? list as TeamMember[] : []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load team members.");
    } finally {
      setLoading(false);
    }
  }, [api.mode, api.userSub, api.request, eventId, isOwner]);

  useEffect(() => { void load(); }, [load]);

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim()) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const response = await api.request(`/events/${encodeURIComponent(eventId)}/coordinator-invitations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(message(payload, `Invitation failed (HTTP ${response.status}).`));
      const result = payload as { invitationSent?: boolean; existingCognitoAccount?: boolean; alreadyActive?: boolean; reactivated?: boolean };
      setNotice(result.alreadyActive ? "This person is already an active coordinator."
        : result.reactivated ? "Coordinator access has been restored."
        : result.invitationSent ? "Cognito invitation sent. The coordinator can set their password and sign in."
        : result.existingCognitoAccount ? "Existing verified Cognito account added as coordinator."
        : "Coordinator membership saved.");
      setEmail("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Invitation failed.");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (member: TeamMember) => {
    if (!window.confirm(`Revoke ${member.email}'s access to this event?`)) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const response = await api.request(`/events/${encodeURIComponent(eventId)}/members/${encodeURIComponent(member.id)}`, { method: "DELETE" });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(message(payload, `Could not revoke access (HTTP ${response.status}).`));
      setNotice(`Access to this event was revoked for ${member.email}.`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not revoke access.");
    } finally {
      setBusy(false);
    }
  };

  if (api.mode !== "aws") return <section className="panel team-page"><p className="eyebrow">Team access</p><h2>Coordinator management requires AWS mode</h2><p className="muted">Switch to the deployed AWS API and sign in as the event owner to invite or revoke coordinators.</p></section>;
  if (!api.userSub) return <section className="panel team-page"><p className="eyebrow">Team access</p><h2>Sign in to manage coordinators</h2><p className="muted">Use the API connection panel on Overview to sign in with the event owner's Cognito account.</p></section>;

  if (api.mode === "aws" && !isOwner) {
    return (
      <section className="team-page">
        <header className="team-page-head">
          <div><p className="eyebrow">Workspace access</p><h2>Coordinators</h2><p className="muted">You coordinate this event. Only the owner can invite or remove coordinators.</p></div>
        </header>
      </section>
    );
  }

  return (
    <section className="team-page">
      <header className="team-page-head">
        <div><p className="eyebrow">Workspace access</p><h2>Coordinators</h2><p className="muted">Invite trusted collaborators to edit venue and seating, and run optimizations. Publishing and team management stay owner-only.</p></div>
      </header>
      <form className="team-invite panel" onSubmit={invite}>
        <label htmlFor="coordinator-email">Coordinator email</label>
        <div className="team-invite-row">
          <input id="coordinator-email" type="email" autoComplete="email" placeholder="name@example.com" value={email} onChange={(event) => setEmail(event.target.value)} required />
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Invite coordinator"}</button>
        </div>
        <p className="muted small">New users receive a Cognito invitation email. Existing Cognito accounts can be linked without creating another account.</p>
      </form>
      {notice && <p className="notice notice-success" role="status">{notice}</p>}
      {error && <p className="notice notice-warning" role="alert">{error}</p>}
      <section className="team-members panel">
        <div className="team-members-head"><h3>Event members</h3><button type="button" className="btn btn-ghost btn-small" onClick={() => void load()} disabled={loading || busy}>{loading ? "Refreshing…" : "Refresh"}</button></div>
        {loading && <p className="muted small">Loading coordinators…</p>}
        {!loading && members.length === 0 && <p className="muted small">No coordinator accounts have been added to this event yet.</p>}
        {members.map((member) => (
          <article className="team-member" key={member.id}>
            <div><strong>{member.email}</strong><p className="muted small">{member.role} · {member.status}</p></div>
            {member.status === "active"
              ? <button type="button" className="btn btn-ghost btn-small" onClick={() => void revoke(member)} disabled={busy}>Revoke access</button>
              : <span className="pill pill-muted">Revoked</span>}
          </article>
        ))}
      </section>
    </section>
  );
}
