import { useState, type FormEvent } from "react";
import { CONSTRAINT_INFO, PRIORITY_LABELS, type SeatingConstraint } from "../../domain/constraint";
import type { Guest } from "../../domain/guest";
import type { Venue } from "../../domain/venue";
import { useApiTarget } from "../../lib/apiTarget";
import { ensureAwsEvent } from "../seating/optimizerClient";
import { AiNotConnectedError, MAX_CONTEXT_GUESTS, buildInterpretRequest, interpretInstruction, type CheckedCandidate, type ConversationTurn } from "./aiInterpret";

/**
 * Interpret → Preview → Confirm. The AI only proposes rules; the user approves, edits or rejects each one, and only
 * approved rules become active. Optimizing stays a separate, explicit step.
 */
export function AiRuleAssistant({
  eventId, guests, venue, describeSubjects, onApprove, onEdit,
}: {
  eventId: string;
  guests: Guest[];
  venue: Venue | null;
  describeSubjects: (c: SeatingConstraint) => string;
  onApprove: (c: SeatingConstraint) => void;
  /** Opens the rule editor on this candidate; the editor's Save counts as approval. */
  onEdit: (c: SeatingConstraint, done: () => void) => void;
}) {
  const api = useApiTarget();
  const [instruction, setInstruction] = useState("");
  const [conversation, setConversation] = useState<ConversationTurn[]>([]);
  const [candidates, setCandidates] = useState<CheckedCandidate[]>([]);
  const [clarification, setClarification] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notConnected, setNotConnected] = useState(false);
  const [contextNote, setContextNote] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const text = instruction.trim();
    if (!text) return;
    setBusy(true); setError(null);
    try {
      let serverEventId = eventId;
      if (api.mode === "aws") {
        if (!api.userSub || !venue) throw new Error("Sign in to the AWS API first (Overview → API connection).");
        serverEventId = await ensureAwsEvent(api.request, { userSub: api.userSub, venueId: venue.id, name: venue.name });
      }
      const request = buildInterpretRequest(text, conversation, guests, venue);
      const attending = guests.filter((g) => g.status === "active").length;
      setContextNote(request.context.guests.length < attending ? `Sent the ${request.context.guests.length} of ${attending} guests most relevant to your words (the API accepts up to ${MAX_CONTEXT_GUESTS}). Name a family or group if the AI misses someone.` : null);
      const answer = await interpretInstruction(api.request, serverEventId, request, { eventId, guests, venue });
      const reply = answer.clarification ?? (answer.candidates.map((c) => c.interpretation).join(" ") || "No rule found in that instruction.");
      setConversation((turns) => [...turns, { role: "user" as const, text }, { role: "assistant" as const, text: reply }].slice(-10));
      setCandidates(answer.candidates);
      setClarification(answer.clarification ?? null);
      setInstruction("");
      setNotConnected(false);
    } catch (caught) {
      if (caught instanceof AiNotConnectedError) setNotConnected(true);
      setError(caught instanceof Error ? caught.message : "The AI interpretation failed.");
    } finally {
      setBusy(false);
    }
  };

  const drop = (key: string) => setCandidates((list) => list.filter((c) => c.key !== key));
  const approvable = (c: CheckedCandidate) => c.problems.length === 0 && c.ambiguities.length === 0;
  const approve = (c: CheckedCandidate) => {
    onApprove({ ...c.constraint, status: "active", updatedAt: new Date().toISOString() });
    drop(c.key);
  };
  const reset = () => { setConversation([]); setCandidates([]); setClarification(null); setError(null); };

  return (
    <div className="ai-assistant">
      <form className="ai-ask" onSubmit={submit}>
        <label htmlFor="ai-instruction">
          <span className="ai-tag">AI</span> Describe a seating wish in your own words
        </label>
        <div className="ai-ask-row">
          <textarea
            id="ai-instruction"
            rows={2}
            maxLength={1000}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={clarification ? "Answer the question above…" : "e.g. Keep the Sharma and Kapoor families together, and seat elderly guests near the entrance"}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit(); }}
          />
          <button type="submit" className="btn btn-primary btn-small" disabled={busy || !instruction.trim()}>{busy ? "Interpreting…" : "Interpret"}</button>
        </div>
        <p className="muted small">
          AI suggests rules; it never seats guests. Nothing changes until you approve a rule, and seating changes only when you run the optimizer.
        </p>
      </form>

      {error && <p className={`notice ${notConnected ? "notice-warning" : "notice-error"}`} role="alert">{error}</p>}

      {contextNote && <p className="muted small" role="status">{contextNote}</p>}

      {conversation.length > 0 && (
        <div className="ai-conversation" aria-label="Conversation with the AI">
          {conversation.map((turn, i) => (
            <p key={i} className={`ai-turn ai-turn-${turn.role}`}><strong>{turn.role === "user" ? "You" : "AI"}:</strong> {turn.text}</p>
          ))}
          <button type="button" className="link-button small" onClick={reset}>Start over</button>
        </div>
      )}

      {clarification && <p className="notice notice-warning" role="status"><strong>The AI needs more detail:</strong> {clarification}</p>}

      {candidates.length > 0 && (
        <div className="ai-preview">
          <p className="eyebrow">AI interpretation · proposed rules, not a seating result</p>
          <ul className="rule-list">
            {candidates.map((c) => {
              const target = c.constraint.targetObjectId ? venue?.objects.find((o) => o.id === c.constraint.targetObjectId) : undefined;
              return (
                <li key={c.key} className="rule rule-proposed">
                  <div className="rule-main">
                    <strong>{c.interpretation}</strong>
                    <span className="muted small">
                      {c.typeValid ? CONSTRAINT_INFO[c.constraint.type].label : "Unknown rule"} · {c.constraint.subjectIds.length ? describeSubjects(c.constraint) : "no valid guests"}
                      {target ? ` · ${target.label ?? target.type.replace(/_/g, " ")}` : ""}
                      {c.confidence !== undefined ? ` · AI confidence ${Math.round(c.confidence * 100)}%` : ""}
                    </span>
                    {c.ambiguities.map((a, i) => <span key={`a${i}`} className="small text-warning">Unclear: {a}</span>)}
                    {c.problems.map((p, i) => <span key={`p${i}`} className="small text-danger">{p}</span>)}
                  </div>
                  <span className={`badge ${c.constraint.priority === "must" ? "badge-danger" : c.constraint.priority === "prefer" ? "badge-gold" : ""}`}>{PRIORITY_LABELS[c.constraint.priority]}</span>
                  <div className="rule-actions">
                    <button type="button" className="btn btn-primary btn-small" disabled={!approvable(c)} onClick={() => approve(c)} title={approvable(c) ? "Add this rule" : "Fix or clarify it first (Edit), or answer the AI's question"}>Approve</button>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => onEdit(c.constraint, () => drop(c.key))}>Edit</button>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => drop(c.key)}>Reject</button>
                  </div>
                </li>
              );
            })}
          </ul>
          {candidates.filter(approvable).length > 1 && (
            <button type="button" className="btn btn-ghost btn-small" onClick={() => candidates.filter(approvable).forEach(approve)}>Approve all {candidates.filter(approvable).length} clear rules</button>
          )}
        </div>
      )}
    </div>
  );
}
