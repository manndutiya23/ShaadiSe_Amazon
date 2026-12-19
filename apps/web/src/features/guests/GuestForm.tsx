import { useMemo, useState, type FormEvent } from "react";
import {
  AGE_GROUPS,
  AGE_GROUP_LABELS,
  DIETARY_LABELS,
  DIETARY_PREFERENCES,
  GENDERS,
  GENDER_LABELS,
  type AgeGroup,
  type DietaryPreference,
  type Gender,
  type Guest,
} from "../../domain/guest";
import { newId } from "../../domain/geometry";

interface Props {
  /** The guest to edit, or null to add a new one. */
  guest: Guest | null;
  eventId: string;
  allGuests: Guest[];
  saving: boolean;
  onSave: (guest: Guest) => void;
  onCancel: () => void;
}

const normalise = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Manual guest entry and editing, with the same rules as the CSV import and the shared guest schema. */
export function GuestForm({ guest, eventId, allGuests, saving, onSave, onCancel }: Props) {
  const [fullName, setFullName] = useState(guest?.fullName ?? "");
  const [ageGroup, setAgeGroup] = useState<AgeGroup>(guest?.ageGroup ?? "adult");
  const [familyGroupId, setFamilyGroupId] = useState(guest?.familyGroupId ?? "");
  const [relationshipToCouple, setRelationship] = useState(guest?.relationshipToCouple ?? "");
  const [dietaryPreference, setDiet] = useState<DietaryPreference>(guest?.dietaryPreference ?? "vegetarian");
  const [gender, setGender] = useState<Gender>(guest?.gender ?? "unspecified");
  const [mobility, setMobility] = useState(Boolean(guest?.accessibility?.mobilityAssistance));
  const [wheelchair, setWheelchair] = useState(Boolean(guest?.accessibility?.wheelchairAccess));
  const [accessNotes, setAccessNotes] = useState(guest?.accessibility?.notes ?? "");
  const [isVip, setVip] = useState(Boolean(guest?.isVip));
  const [notes, setNotes] = useState(guest?.notes ?? "");
  const [attending, setAttending] = useState((guest?.status ?? "active") === "active");
  const [tried, setTried] = useState(false);

  const families = useMemo(() => [...new Set(allGuests.map((g) => g.familyGroupId))].sort(), [allGuests]);
  const relationships = useMemo(() => [...new Set(allGuests.map((g) => g.relationshipToCouple))].sort(), [allGuests]);

  const errors: Partial<Record<"fullName" | "familyGroupId" | "relationshipToCouple", string>> = {};
  if (!fullName.trim()) errors.fullName = "Enter the guest's name.";
  else if (fullName.trim().length > 160) errors.fullName = "Names can be at most 160 characters.";
  if (!familyGroupId.trim()) errors.familyGroupId = "Enter a family group, for example sharma-family.";
  else if (familyGroupId.trim().length > 100) errors.familyGroupId = "At most 100 characters.";
  if (!relationshipToCouple.trim()) errors.relationshipToCouple = "Enter how they know the couple.";
  else if (relationshipToCouple.trim().length > 100) errors.relationshipToCouple = "At most 100 characters.";
  const valid = Object.keys(errors).length === 0;

  const duplicate = allGuests.find(
    (g) => g.id !== guest?.id && normalise(g.fullName) === normalise(fullName) && normalise(g.familyGroupId) === normalise(familyGroupId),
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid) return;
    const now = new Date().toISOString();
    const accessibility = mobility || wheelchair || accessNotes.trim()
      ? { mobilityAssistance: mobility, wheelchairAccess: wheelchair, ...(accessNotes.trim() ? { notes: accessNotes.trim().slice(0, 500) } : {}) }
      : undefined;
    const next: Guest = {
      ...(guest ?? { id: newId(), eventId, relationshipToGuests: [], createdAt: now }),
      fullName: fullName.trim(),
      ageGroup,
      familyGroupId: familyGroupId.trim(),
      relationshipToCouple: relationshipToCouple.trim(),
      dietaryPreference,
      gender,
      status: attending ? "active" : "cancelled",
      updatedAt: now,
    };
    // Optional fields are removed rather than stored empty.
    if (accessibility) next.accessibility = accessibility; else delete next.accessibility;
    if (isVip) next.isVip = true; else delete next.isVip;
    if (notes.trim()) next.notes = notes.trim().slice(0, 1000); else delete next.notes;
    onSave(next);
  };

  const fieldError = (key: keyof typeof errors) => (tried && errors[key] ? <span className="field-error">{errors[key]}</span> : null);

  return (
    <form className="panel guest-form" onSubmit={submit} noValidate aria-labelledby="guest-form-heading">
      <div className="seating-section-heading">
        <div>
          <p className="eyebrow">{guest ? "Edit guest" : "Add a guest"}</p>
          <h3 id="guest-form-heading">{guest ? guest.fullName : "New guest"}</h3>
        </div>
      </div>

      <div className="guest-form-grid">
        <label className="field">
          <span>Full name</span>
          <input type="text" value={fullName} maxLength={160} onChange={(e) => setFullName(e.target.value)} aria-invalid={tried && Boolean(errors.fullName)} autoFocus />
          {fieldError("fullName")}
        </label>
        <label className="field">
          <span>Family group</span>
          <input type="text" list="guest-form-families" value={familyGroupId} maxLength={100} onChange={(e) => setFamilyGroupId(e.target.value)} aria-invalid={tried && Boolean(errors.familyGroupId)} />
          <datalist id="guest-form-families">{families.map((f) => <option key={f} value={f} />)}</datalist>
          {fieldError("familyGroupId")}
        </label>
        <label className="field">
          <span>Relationship to the couple</span>
          <input type="text" list="guest-form-relationships" value={relationshipToCouple} maxLength={100} onChange={(e) => setRelationship(e.target.value)} aria-invalid={tried && Boolean(errors.relationshipToCouple)} />
          <datalist id="guest-form-relationships">{relationships.map((r) => <option key={r} value={r} />)}</datalist>
          {fieldError("relationshipToCouple")}
        </label>
        <label className="field">
          <span>Age group</span>
          <select value={ageGroup} onChange={(e) => setAgeGroup(e.target.value as AgeGroup)}>
            {AGE_GROUPS.map((a) => <option key={a} value={a}>{AGE_GROUP_LABELS[a]}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Diet</span>
          <select value={dietaryPreference} onChange={(e) => setDiet(e.target.value as DietaryPreference)}>
            {DIETARY_PREFERENCES.map((d) => <option key={d} value={d}>{DIETARY_LABELS[d]}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Gender* (figurines only)</span>
          <select value={gender} onChange={(e) => setGender(e.target.value as Gender)}>
            {GENDERS.map((g) => <option key={g} value={g}>{GENDER_LABELS[g]}</option>)}
          </select>
        </label>
      </div>

      <div className="guest-form-checks">
        <label className="check"><input type="checkbox" checked={attending} onChange={(e) => setAttending(e.target.checked)} /> Attending</label>
        <label className="check"><input type="checkbox" checked={isVip} onChange={(e) => setVip(e.target.checked)} /> VIP</label>
        <label className="check"><input type="checkbox" checked={mobility} onChange={(e) => setMobility(e.target.checked)} /> Needs mobility assistance</label>
        <label className="check"><input type="checkbox" checked={wheelchair} onChange={(e) => setWheelchair(e.target.checked)} /> Needs wheelchair access</label>
      </div>

      <div className="guest-form-grid">
        <label className="field">
          <span>Accessibility notes (private)</span>
          <input type="text" value={accessNotes} maxLength={500} onChange={(e) => setAccessNotes(e.target.value)} />
        </label>
        <label className="field">
          <span>Notes (private)</span>
          <input type="text" value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>

      {duplicate && <p className="notice notice-warning small">{duplicate.fullName} is already in the {duplicate.familyGroupId} family. Saving will add a second record.</p>}
      <p className="muted small">Private notes never appear in guest lookup. * Gender is a proposed field, not in the shared schema yet.</p>

      <div className="rule-editor-actions">
        <button type="button" className="btn btn-ghost btn-small" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-primary btn-small" disabled={saving}>{saving ? "Saving…" : guest ? "Save changes" : "Add guest"}</button>
      </div>
    </form>
  );
}
