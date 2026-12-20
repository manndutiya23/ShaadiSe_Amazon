import { useState, type FormEvent } from "react";
import { useEventContext } from "../../lib/eventContext";

/**
 * Creates another owner event on the AWS API and opens it. Used when a fresh
 * event is needed, for example to try a different venue once seating exists.
 */
export function NewEventButton() {
  const ctx = useEventContext();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="link-button" onClick={() => { setOpen(true); setProblem(null); }}>
        New event
      </button>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    const error = await ctx.createOwnerEvent(name);
    setBusy(false);
    if (error) { setProblem(error); return; }
    setOpen(false);
    setName("");
  };

  return (
    <form className="new-event-form" onSubmit={(e) => void submit(e)}>
      <input
        type="text"
        aria-label="New event name"
        placeholder="Event name"
        value={name}
        maxLength={120}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        required
      />
      <button type="submit" className="btn btn-primary btn-small" disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create"}</button>
      <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      {problem && <span className="small notice-inline-error" role="alert">{problem}</span>}
    </form>
  );
}
