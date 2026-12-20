import { useEffect, useMemo, useState } from "react";
import {
  CONSTRAINT_INFO,
  CONSTRAINT_TYPES,
  PRIORITY_LABELS,
  type ConstraintPriority,
  type ConstraintType,
  type SeatingConstraint,
} from "../../domain/constraint";
import type { Guest } from "../../domain/guest";
import type { Venue } from "../../domain/venue";
import { useEventContext } from "../../lib/eventContext";
import { useGuestStore } from "../guests/guestStore";
import { useSeatingOptimization } from "../seating/seatingStore";
import { useVenueStore } from "../venue/venueStore";
import { AiRuleAssistant } from "./AiRuleAssistant";

type SubjectKind = "guest" | "family_group";

interface Draft {
  id?: string;
  type: ConstraintType;
  subjectType: SubjectKind;
  subjectIds: string[];
  targetObjectId: string;
  distance: string;
  groupingMode: "together" | "separate";
  priority: ConstraintPriority;
  description: string;
  descriptionEdited: boolean;
  /** Kept when editing an AI proposal, so the saved rule still shows where it came from. */
  source?: SeatingConstraint["source"];
}

const EMPTY_DRAFT: Draft = {
  type: "keep_together",
  subjectType: "guest",
  subjectIds: [],
  targetObjectId: "",
  distance: "",
  groupingMode: "together",
  priority: "prefer",
  description: "",
  descriptionEdited: false,
};

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function familyLabel(id: string) {
  return id.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function subjectSummary(subjectType: string, ids: string[], guestsById: Map<string, Guest>) {
  if (subjectType === "family_group") {
    return ids.length <= 3 ? ids.map(familyLabel).join(", ") : plural(ids.length, "family", "families");
  }
  if (ids.length <= 3) return ids.map((id) => guestsById.get(id)?.fullName ?? "Removed guest").join(", ");
  return plural(ids.length, "guest");
}

function autoDescription(draft: Draft, guestsById: Map<string, Guest>, venue: Venue | null): string {
  const info = CONSTRAINT_INFO[draft.type];
  const who = draft.subjectIds.length ? subjectSummary(draft.subjectType, draft.subjectIds, guestsById) : "Selected guests";
  const target = venue?.objects.find((o) => o.id === draft.targetObjectId);
  const where = target ? ` (${target.label ?? target.type.replace(/_/g, " ")})` : "";
  const mode = info.hasGroupingMode ? (draft.groupingMode === "separate" ? ", kept separate" : "") : "";
  return `${who}: ${info.label.toLowerCase()}${where}${mode}`.slice(0, 500);
}

export function ConstraintsPanel() {
  const { guests } = useGuestStore();
  const eventId = useEventContext().event?.eventId ?? "";
  const { venue } = useVenueStore();
  const { constraints, saveConstraint, removeConstraint, result } = useSeatingOptimization();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Called after the editor saves an AI proposal, to take it off the preview list.
  const [afterSave, setAfterSave] = useState<(() => void) | null>(null);
  // "Generate again to apply it" is out of date once a new run finishes.
  const runId = result?.optimizationRunId;
  useEffect(() => setNotice(null), [runId]);

  const active = useMemo(() => guests.filter((g) => g.status === "active"), [guests]);
  const guestsById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests]);
  const eventConstraints = constraints.filter((c) => c.eventId === eventId);
  const activeCount = eventConstraints.filter((c) => c.status === "active").length;

  const make = (fields: Omit<SeatingConstraint, "id" | "eventId" | "createdAt" | "updatedAt" | "status">, id?: string): SeatingConstraint => {
    const now = new Date().toISOString();
    const existing = id ? constraints.find((c) => c.id === id) : undefined;
    return {
      ...fields,
      id: id ?? crypto.randomUUID(),
      eventId,
      status: existing?.status ?? "active",
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
  };

  const presets = useMemo(() => {
    const elderly = active.filter((g) => g.ageGroup === "elderly").map((g) => g.id);
    const access = active.filter((g) => g.accessibility?.wheelchairAccess || g.accessibility?.mobilityAssistance).map((g) => g.id);
    const vipFamilies = [...new Set(active.filter((g) => g.isVip).map((g) => g.familyGroupId))];
    const families = [...new Set(active.map((g) => g.familyGroupId))];
    return [
      { key: "elderly-entrance", label: "Elderly guests near the entrance", count: elderly.length, unit: "guest",
        build: () => make({ type: "near_entrance", subjectType: "guest", subjectIds: elderly, priority: "prefer", source: "preset", description: `Elderly guests (${elderly.length}) sit near the entrance` }) },
      { key: "access-route", label: "Wheelchair and mobility needs on an accessible route", count: access.length, unit: "guest",
        build: () => make({ type: "accessible_route", subjectType: "guest", subjectIds: access, priority: "must", source: "preset", description: `Guests needing wheelchair or mobility access (${access.length}) sit on an accessible route` }) },
      { key: "elderly-dance", label: "Elderly guests away from the dance floor", count: elderly.length, unit: "guest",
        build: () => make({ type: "avoid_activity_area", subjectType: "guest", subjectIds: elderly, priority: "low", source: "preset", description: `Elderly guests (${elderly.length}) sit away from the dance floor` }) },
      { key: "vip-stage", label: "VIP families near the stage", count: vipFamilies.length, unit: "family",
        build: () => make({ type: "near_stage", subjectType: "family_group", subjectIds: vipFamilies, priority: "prefer", source: "preset", description: `VIP families (${vipFamilies.length}) sit near the stage` }) },
      { key: "diet", label: "Group guests by diet", count: families.length, unit: "family",
        build: () => make({ type: "dietary_grouping", subjectType: "family_group", subjectIds: families, priority: "low", source: "preset", parameters: { mode: "together" }, description: "Guests with the same diet share tables where possible" }) },
    ];
  }, [active, eventId, constraints]); // eslint-disable-line react-hooks/exhaustive-deps

  const addPreset = (preset: (typeof presets)[number]) => {
    if (preset.count === 0) {
      setNotice(`No attending guests match “${preset.label}”, so the rule was not added.`);
      return;
    }
    saveConstraint(preset.build());
    setNotice(`Added: ${preset.label}. The guest list is captured now; add the rule again after importing more guests.`);
  };

  const edit = (c: SeatingConstraint, done?: () => void) => {
    setAfterSave(() => done ?? null);
    const info = CONSTRAINT_INFO[c.type];
    setDraft({
      id: c.id,
      type: c.type,
      subjectType: c.subjectType === "family_group" ? "family_group" : "guest",
      subjectIds: c.subjectIds,
      targetObjectId: c.targetObjectId ?? "",
      distance: info.distanceKey && typeof c.parameters?.[info.distanceKey] === "number" ? String(c.parameters[info.distanceKey]) : "",
      groupingMode: c.parameters?.mode === "separate" ? "separate" : "together",
      priority: c.priority,
      description: c.description,
      descriptionEdited: true,
      source: c.source,
    });
    setNotice(null);
  };

  const toggleStatus = (c: SeatingConstraint) =>
    saveConstraint({ ...c, status: c.status === "active" ? "disabled" : "active", updatedAt: new Date().toISOString() });

  return (
    <section className="panel constraints-panel" aria-labelledby="constraints-heading">
      <div className="seating-section-heading">
        <div>
          <p className="eyebrow">Seating rules</p>
          <h3 id="constraints-heading">Preferences the optimizer must respect</h3>
          <p className="muted small">
            {activeCount === 0 ? "No active rules: the optimizer uses only family groups and guest details." : `${plural(activeCount, "active rule")} will be sent with the next run.`}{" "}
            “Must” rules are reported as errors when they cannot be met; the others are weighed against each other.
          </p>
        </div>
        {!draft && (
          <button type="button" className="btn btn-primary btn-small" onClick={() => { setDraft({ ...EMPTY_DRAFT }); setNotice(null); }} disabled={active.length === 0}>
            Add rule
          </button>
        )}
      </div>

      {!draft && active.length > 0 && (
        <div className="preset-row" role="group" aria-label="Quick rules">
          <span className="muted small">Quick rules:</span>
          {presets.map((p) => (
            <button key={p.key} type="button" className="btn btn-ghost btn-small" onClick={() => addPreset(p)} title={`${plural(p.count, p.unit, p.unit === "family" ? "families" : undefined)} match today`}>
              + {p.label}
            </button>
          ))}
        </div>
      )}

      {/* Stays mounted while the editor is open, so other pending proposals are not lost. */}
      {active.length > 0 && (
        <div hidden={Boolean(draft)}>
        <AiRuleAssistant
          eventId={eventId}
          guests={guests}
          venue={venue}
          describeSubjects={(c) => subjectSummary(c.subjectType, c.subjectIds, guestsById)}
          onApprove={(c) => { saveConstraint(c); setNotice("AI-suggested rule approved. Generate again to apply it."); }}
          onEdit={(c, done) => edit(c, done)}
        />
        </div>
      )}

      {notice && <p className="notice small" role="status">{notice}</p>}

      {draft && (
        <RuleEditor
          draft={draft}
          setDraft={setDraft}
          guests={active}
          guestsById={guestsById}
          venue={venue}
          onCancel={() => { setDraft(null); setAfterSave(null); }}
          onSave={(d) => {
            const info = CONSTRAINT_INFO[d.type];
            const parameters: Record<string, unknown> = {};
            const distance = Number(d.distance);
            if (info.distanceKey && d.distance.trim() && Number.isFinite(distance) && distance > 0) parameters[info.distanceKey] = distance;
            if (info.hasGroupingMode) parameters.mode = d.groupingMode;
            const existing = d.id ? constraints.find((c) => c.id === d.id) : undefined;
            saveConstraint(make({
              type: d.type,
              subjectType: d.subjectType,
              subjectIds: d.subjectIds,
              ...(info.defaultTargets && d.targetObjectId ? { targetObjectId: d.targetObjectId } : {}),
              priority: d.priority,
              source: d.source ?? existing?.source ?? "manual",
              description: (d.description.trim() || autoDescription(d, guestsById, venue)).slice(0, 500),
              ...(Object.keys(parameters).length ? { parameters } : {}),
            }, d.id));
            setDraft(null);
            const fromAi = afterSave !== null;
            afterSave?.();
            setAfterSave(null);
            setNotice(fromAi ? "AI-suggested rule approved with your edits. Generate again to apply it." : d.id ? "Rule updated. Generate again to apply it." : "Rule added. Generate again to apply it.");
          }}
        />
      )}

      {eventConstraints.length > 0 && (
        <ul className="rule-list">
          {eventConstraints.map((c) => {
            const target = c.targetObjectId ? venue?.objects.find((o) => o.id === c.targetObjectId) : undefined;
            const missingTarget = c.targetObjectId && venue && !target;
            const missingGuests = c.subjectType === "guest" ? c.subjectIds.filter((id) => !guestsById.has(id)).length : 0;
            return (
              <li key={c.id} className={`rule ${c.status !== "active" ? "rule-off" : ""}`}>
                <div className="rule-main">
                  <strong>{c.description}</strong>
                  <span className="muted small">
                    {CONSTRAINT_INFO[c.type].label} · {subjectSummary(c.subjectType, c.subjectIds, guestsById)}
                    {target ? ` · ${target.label ?? target.type}` : ""}
                    {c.source === "preset" ? " · quick rule" : c.source === "ai" ? " · suggested by AI, approved by you" : ""}
                  </span>
                  {missingTarget && <span className="small text-warning">The object this rule pointed at was removed; the nearest matching object is used instead.</span>}
                  {missingGuests > 0 && <span className="small text-warning">{plural(missingGuests, "guest")} in this rule no longer exist and will be ignored.</span>}
                </div>
                <span className={`badge ${c.priority === "must" ? "badge-danger" : c.priority === "prefer" ? "badge-gold" : ""}`}>{PRIORITY_LABELS[c.priority]}</span>
                <div className="rule-actions">
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => toggleStatus(c)} aria-pressed={c.status === "active"}>
                    {c.status === "active" ? "On" : "Off"}
                  </button>
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => edit(c)}>Edit</button>
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => removeConstraint(c.id)} aria-label={`Delete rule: ${c.description}`}>Delete</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function RuleEditor({
  draft, setDraft, guests, guestsById, venue, onCancel, onSave,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  guests: Guest[];
  guestsById: Map<string, Guest>;
  venue: Venue | null;
  onCancel: () => void;
  onSave: (d: Draft) => void;
}) {
  const [query, setQuery] = useState("");
  const info = CONSTRAINT_INFO[draft.type];
  const update = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    if (!next.descriptionEdited) next.description = autoDescription(next, guestsById, venue);
    setDraft(next);
  };

  const families = useMemo(() => {
    const counts = new Map<string, number>();
    for (const g of guests) counts.set(g.familyGroupId, (counts.get(g.familyGroupId) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [guests]);

  const q = query.trim().toLowerCase();
  const options =
    draft.subjectType === "guest"
      ? guests.filter((g) => !q || g.fullName.toLowerCase().includes(q) || g.familyGroupId.toLowerCase().includes(q)).slice(0, 60).map((g) => ({ id: g.id, label: g.fullName, hint: familyLabel(g.familyGroupId) }))
      : families.filter(([id]) => !q || id.toLowerCase().includes(q)).slice(0, 60).map(([id, n]) => ({ id, label: familyLabel(id), hint: plural(n, "guest") }));
  const selected = new Set(draft.subjectIds);
  const toggle = (id: string) => update({ subjectIds: selected.has(id) ? draft.subjectIds.filter((x) => x !== id) : [...draft.subjectIds, id] });

  const targets = info.defaultTargets ? (venue?.objects ?? []).filter((o) => o.type !== "decoration") : [];
  const tooFew = draft.subjectIds.length < info.minSubjects;

  return (
    <form
      className="rule-editor"
      onSubmit={(e) => { e.preventDefault(); if (!tooFew) onSave(draft); }}
    >
      <div className="rule-editor-grid">
        <label className="field">
          <span>Rule</span>
          <select value={draft.type} onChange={(e) => update({ type: e.target.value as ConstraintType, targetObjectId: "", distance: "" })}>
            {CONSTRAINT_TYPES.map((t) => <option key={t} value={t}>{CONSTRAINT_INFO[t].label}</option>)}
          </select>
          <span className="muted small">{info.help}</span>
        </label>

        <fieldset className="field">
          <legend>Priority</legend>
          <div className="segmented" role="radiogroup" aria-label="Priority">
            {(["must", "prefer", "low"] as const).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={draft.priority === p} className={draft.priority === p ? "active" : ""} onClick={() => update({ priority: p })}>
                {PRIORITY_LABELS[p]}
              </button>
            ))}
          </div>
        </fieldset>

        {info.defaultTargets && (
          <label className="field">
            <span>Place</span>
            <select value={draft.targetObjectId} onChange={(e) => update({ targetObjectId: e.target.value })}>
              <option value="">Nearest {info.defaultTargets.map((t) => t.replace(/_/g, " ")).join(" / ")} (default)</option>
              {targets.map((o) => <option key={o.id} value={o.id}>{o.label ?? o.type.replace(/_/g, " ")}</option>)}
            </select>
          </label>
        )}
        {info.distanceKey && (
          <label className="field">
            <span>{info.distanceKey === "minDistanceMeters" ? "At least (metres)" : "Within (metres)"}</span>
            <input type="number" min="1" max="200" step="0.5" inputMode="decimal" placeholder="Default: a quarter of the hall" value={draft.distance} onChange={(e) => update({ distance: e.target.value })} />
          </label>
        )}
        {info.hasGroupingMode && (
          <label className="field">
            <span>Mode</span>
            <select value={draft.groupingMode} onChange={(e) => update({ groupingMode: e.target.value as Draft["groupingMode"] })}>
              <option value="together">Same {draft.type === "dietary_grouping" ? "diet" : "age group"} sits together</option>
              <option value="separate">Different {draft.type === "dietary_grouping" ? "diets" : "age groups"} kept apart</option>
            </select>
          </label>
        )}
      </div>

      <div className="field">
        <span>Who</span>
        <div className="subject-toolbar">
          <div className="segmented" role="radiogroup" aria-label="Choose guests or families">
            <button type="button" role="radio" aria-checked={draft.subjectType === "guest"} className={draft.subjectType === "guest" ? "active" : ""} onClick={() => update({ subjectType: "guest", subjectIds: [] })}>Guests</button>
            <button type="button" role="radio" aria-checked={draft.subjectType === "family_group"} className={draft.subjectType === "family_group" ? "active" : ""} onClick={() => update({ subjectType: "family_group", subjectIds: [] })}>Families</button>
          </div>
          <input type="search" placeholder={draft.subjectType === "guest" ? "Search guests or family" : "Search families"} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search" />
          {draft.subjectIds.length > 0 && <button type="button" className="btn btn-ghost btn-small" onClick={() => update({ subjectIds: [] })}>Clear {draft.subjectIds.length}</button>}
        </div>
        {draft.subjectIds.length > 0 && (
          <div className="chips">
            {draft.subjectIds.slice(0, 12).map((id) => (
              <button key={id} type="button" className="chip" onClick={() => toggle(id)} aria-label={`Remove ${draft.subjectType === "guest" ? guestsById.get(id)?.fullName ?? "guest" : familyLabel(id)}`}>
                {draft.subjectType === "guest" ? guestsById.get(id)?.fullName ?? "Removed guest" : familyLabel(id)} ×
              </button>
            ))}
            {draft.subjectIds.length > 12 && <span className="muted small">and {draft.subjectIds.length - 12} more</span>}
          </div>
        )}
        <ul className="subject-options" aria-label="Matches">
          {options.map((o) => (
            <li key={o.id}>
              <label className="check">
                <input type="checkbox" checked={selected.has(o.id)} onChange={() => toggle(o.id)} />
                <span>{o.label}</span>
                <span className="muted small">{o.hint}</span>
              </label>
            </li>
          ))}
          {options.length === 0 && <li className="muted small">No matches.</li>}
        </ul>
      </div>

      <label className="field">
        <span>Description</span>
        <input type="text" maxLength={500} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value, descriptionEdited: true })} />
      </label>

      <div className="rule-editor-actions">
        {tooFew && <span className="muted small">Pick at least {plural(info.minSubjects, draft.subjectType === "guest" ? "guest" : "family", draft.subjectType === "guest" ? "guests" : "families")}.</span>}
        <button type="button" className="btn btn-ghost btn-small" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-primary btn-small" disabled={tooFew}>{draft.id ? "Save rule" : "Add rule"}</button>
      </div>
    </form>
  );
}
