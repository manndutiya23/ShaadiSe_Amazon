import { useMemo, useRef, useState, type DragEvent } from "react";
import { AGE_GROUP_LABELS, DIETARY_LABELS, GENDER_LABELS, type Guest } from "../../domain/guest";
import { downloadCsv, parseCsv } from "../../lib/csv";
import { buildDemoGuestCsvRows } from "../../mocks/demoGuests";
import {
  autoMapColumns,
  errorReportRows,
  GUEST_FIELDS,
  isNumericAgeHeader,
  mappingProblems,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  TEMPLATE_EXAMPLE_ROWS,
  TEMPLATE_HEADERS,
  validateRows,
  type ColumnMapping,
  type GuestFieldKey,
} from "./guestCsv";
import { GuestForm } from "./GuestForm";
import { useGuestStore } from "./guestStore";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

interface LoadedFile {
  name: string;
  /** Raw text, uploaded as-is for an AWS import. */
  text: string;
  headers: string[];
  rows: string[][];
}

export function GuestsPage() {
  const { guests, state, error, serviceMode, clearGuests, saveGuest, eventId, canEdit } = useGuestStore();
  /** undefined: form closed; null: adding a new guest; a guest: editing that guest. */
  const [editing, setEditing] = useState<Guest | null | undefined>(undefined);
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [lastImport, setLastImport] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const readFile = async (f: File) => {
    setFileError(null);
    setLastImport(null);
    if (!/\.csv$/i.test(f.name) && f.type !== "text/csv") return setFileError(`"${f.name}" is not a .csv file.`);
    if (f.size > MAX_IMPORT_BYTES) return setFileError(`"${f.name}" is larger than 2 MB.`);
    const text = await f.text();
    const table = parseCsv(text);
    if (table.length < 2) return setFileError(`"${f.name}" has no guest rows under the header row.`);
    if (table.length - 1 > MAX_IMPORT_ROWS) return setFileError(`"${f.name}" has ${table.length - 1} rows; the limit is ${MAX_IMPORT_ROWS}.`);
    setFile({ name: f.name, text, headers: table[0].map((h) => h.trim()), rows: table.slice(1) });
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files[0];
    if (f) void readFile(f);
  };

  const active = guests.filter((g) => g.status === "active").length;
  const families = new Set(guests.map((g) => g.familyGroupId)).size;

  return (
    <div className="guests-page">
      <header className="guests-header">
        <div>
          <h2>Guests</h2>
          <p className="muted tabular">
            {state === "loading"
              ? "Loading guest list…"
              : `${guests.length} guests · ${active} attending · ${families} family groups · ${serviceMode === "mock" ? "stored in this browser (mock, no API yet)" : "stored on the AWS API for this event"}`}
          </p>
        </div>
        <div className="toolbar-group">
          <button type="button" className="btn btn-primary btn-small" onClick={() => { setEditing(null); setLastImport(null); }} disabled={!canEdit || state === "loading" || editing !== undefined}>
            Add guest
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => downloadCsv("shaadise-guest-template.csv", [TEMPLATE_HEADERS, ...TEMPLATE_EXAMPLE_ROWS])}>
            Download template
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => downloadCsv("shaadise-synthetic-guests.csv", buildDemoGuestCsvRows())}>
            Download sample CSV (450 synthetic guests)
          </button>
        </div>
      </header>

      {!canEdit && <p className="notice">You coordinate this event: you can view guests, but only the owner can add, edit or import them.</p>}
      {error && <p className="notice notice-error">{state === "error" && guests.length === 0 ? "Could not load the guest list" : "Could not save"}: {error}</p>}
      {lastImport && <p className="notice notice-success">{lastImport}</p>}

      {editing !== undefined && (
        <GuestForm
          key={editing?.id ?? "new"}
          guest={editing}
          eventId={eventId}
          allGuests={guests}
          saving={state === "saving"}
          onCancel={() => setEditing(undefined)}
          onSave={async (g) => {
            if (await saveGuest(g)) {
              setLastImport(editing ? `Saved changes to ${g.fullName}.` : `Added ${g.fullName}.`);
              setEditing(undefined);
            }
          }}
        />
      )}

      {!file && canEdit && (
        <div
          className={`dropzone${dragging ? " dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <strong>Upload a guest list</strong>
          <span className="muted">Drop a .csv file here, or choose one. Columns are matched for you and every row is checked before anything is imported.</span>
          <button type="button" className="btn btn-primary" onClick={() => input.current?.click()}>
            Choose CSV file
          </button>
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            hidden
            aria-label="Guest CSV file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void readFile(f);
            }}
          />
          {fileError && <span className="dropzone-error">{fileError}</span>}
          <span className="muted small">Up to {MAX_IMPORT_ROWS} rows, 2 MB. Age is collected as an age group only (child, adult, elderly); a numeric age column is ignored.</span>
        </div>
      )}

      {file && (
        <ImportReview
          file={file}
          onCancel={() => setFile(null)}
          onDone={(message) => {
            setFile(null);
            setLastImport(message);
          }}
        />
      )}

      <GuestList guests={guests} canEdit={canEdit} onEdit={(g) => { setEditing(g); setLastImport(null); window.scrollTo({ top: 0, behavior: "smooth" }); }} />

      {guests.length > 0 && !file && serviceMode === "mock" && (
        <div className="danger-row">
          {confirmClear ? (
            <>
              <span>Remove all {guests.length} guests from this browser?</span>
              <button
                type="button"
                className="btn btn-warning btn-small"
                onClick={async () => {
                  setConfirmClear(false);
                  if (await clearGuests()) setLastImport("Guest list cleared.");
                }}
              >
                Yes, clear the list
              </button>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirmClear(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirmClear(true)}>
              Clear guest list
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ImportReview({ file, onCancel, onDone }: { file: LoadedFile; onCancel: () => void; onDone: (message: string) => void }) {
  const { guests, eventId, importGuests, importCsv, state, serviceMode } = useGuestStore();
  const onApi = serviceMode === "live";
  const [mapping, setMapping] = useState<ColumnMapping>(() => autoMapColumns(file.headers));
  // The API import is append-only: it never replaces the existing list.
  const [mode, setMode] = useState<"append" | "replace">(guests.length > 0 || onApi ? "append" : "replace");
  const [phase, setPhase] = useState<string | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);

  const problems = mappingProblems(mapping);
  const mappingComplete = problems.length === 0;
  const results = useMemo(
    () => (mappingComplete ? validateRows(file.rows, mapping, { eventId, existing: mode === "append" ? guests : [] }) : []),
    [file.rows, mapping, mappingComplete, eventId, guests, mode],
  );

  const valid = results.filter((r) => r.guest);
  const invalid = results.filter((r) => !r.guest);
  const duplicates = valid.filter((r) => r.duplicateOf);
  const toImport = valid.filter((r) => !(skipDuplicates && r.duplicateOf));
  const flagged = results.filter((r) => r.errors.length > 0 || r.warnings.length > 0);
  const ageColumns = file.headers.filter(isNumericAgeHeader);

  const nameColumn = mapping.indexOf("fullName");
  const sample = (column: number) => file.rows.find((r) => (r[column] ?? "").trim())?.[column] ?? "";

  const runImport = async () => {
    if (onApi) {
      const counts = await importCsv(
        { fileName: file.name, text: file.text, headers: file.headers, columnMapping: mapping, skipDuplicates },
        (p) => setPhase(p === "reserving" ? "Reserving the import…" : p === "uploading" ? "Uploading the file to S3…" : "The import Lambda is checking each row…"),
      );
      setPhase(null);
      if (!counts) return;
      const left = [
        counts.invalid > 0 && `${plural(counts.invalid, "row")} with errors`,
        counts.skippedDuplicates > 0 && plural(counts.skippedDuplicates, "possible duplicate"),
      ].filter(Boolean);
      onDone(`The API imported ${plural(counts.imported, "guest")} from ${file.name}${left.length ? `; it left out ${left.join(" and ")}` : ""}.`);
      return;
    }
    const ok = await importGuests(
      toImport.map((r) => r.guest!),
      mode,
    );
    if (!ok) return;
    const skipped = [
      invalid.length > 0 && `${plural(invalid.length, "row")} with errors`,
      skipDuplicates && duplicates.length > 0 && plural(duplicates.length, "possible duplicate"),
    ].filter(Boolean);
    onDone(`Imported ${plural(toImport.length, "guest")} from ${file.name}${skipped.length ? `; left out ${skipped.join(" and ")}` : ""}.`);
  };

  return (
    <section className="import-review" aria-label="Review CSV import">
      <div className="import-head">
        <div>
          <p className="eyebrow">Review import</p>
          <h3>{file.name}</h3>
          <span className="muted tabular">
            {file.rows.length} rows · {file.headers.length} columns
          </span>
        </div>
        <button type="button" className="btn btn-ghost btn-small" onClick={onCancel}>
          Cancel
        </button>
      </div>

      <div className="import-grid">
        <div>
          <h4>1. Match columns</h4>
          <table className="mapping-table">
            <thead>
              <tr>
                <th>Column in your file</th>
                <th>Example</th>
                <th>Import as</th>
              </tr>
            </thead>
            <tbody>
              {file.headers.map((header, column) => (
                <tr key={`${header}-${column}`}>
                  <td>{header || <em className="muted">(no header)</em>}</td>
                  <td className="muted truncate">{sample(column)}</td>
                  <td>
                    {isNumericAgeHeader(header) ? (
                      <span className="muted small">Ignored: numeric age is not stored</span>
                    ) : (
                      <select
                        aria-label={`Import column ${header} as`}
                        value={mapping[column] ?? ""}
                        onChange={(e) => {
                          const next = [...mapping];
                          next[column] = (e.target.value || null) as GuestFieldKey | null;
                          setMapping(next);
                        }}
                      >
                        <option value="">Don't import</option>
                        {GUEST_FIELDS.map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.label}
                            {f.required ? " *" : ""}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {problems.length > 0 && (
            <ul className="problem-list">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {ageColumns.length > 0 && <p className="muted small">Column "{ageColumns.join('", "')}" looks like a numeric age and will not be imported.</p>}
          {mapping.includes("gender") && (
            <p className="muted small">Gender is a proposed field (not yet in the shared guest schema). It is used only for the 3D figurines and stays in this browser.</p>
          )}
        </div>

        <div>
          <h4>2. Check rows</h4>
          {problems.length > 0 ? (
            <p className="muted">Finish matching the required columns to check the rows.</p>
          ) : (
            <>
              <div className="import-counts tabular">
                <span className="count-ok">{valid.length - duplicates.length} ready</span>
                <span className="count-warn">{plural(duplicates.length, "possible duplicate")}</span>
                <span className="count-error">{plural(invalid.length, "row", "rows")} with errors</span>
              </div>
              {flagged.length === 0 ? (
                <p className="muted">Every row passed the checks.</p>
              ) : (
                <div className="row-issues" role="region" aria-label="Rows with problems" tabIndex={0}>
                  <table>
                    <thead>
                      <tr>
                        <th>Row</th>
                        <th>Name</th>
                        <th>Problem</th>
                      </tr>
                    </thead>
                    <tbody>
                      {flagged.slice(0, 300).map((r) => (
                        <tr key={r.rowNumber} className={r.errors.length ? "issue-error" : "issue-warn"}>
                          <td className="tabular">{r.rowNumber}</td>
                          <td>{(nameColumn >= 0 && r.cells[nameColumn]?.trim()) || <em className="muted">(blank)</em>}</td>
                          <td>{[...r.errors, ...r.warnings].join(" ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {flagged.length > 300 && <p className="muted small">Showing the first 300 of {flagged.length} rows with problems.</p>}
                </div>
              )}
              {invalid.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => downloadCsv(file.name.replace(/\.csv$/i, "") + "-errors.csv", errorReportRows(file.headers, results))}
                >
                  Download {invalid.length} rows with errors to fix and re-upload
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="import-actions">
        {guests.length > 0 && !onApi && (
          <div className="segmented" role="group" aria-label="Import mode">
            <button type="button" className={mode === "append" ? "active" : ""} aria-pressed={mode === "append"} onClick={() => setMode("append")}>
              Add to the {guests.length} existing guests
            </button>
            <button type="button" className={mode === "replace" ? "active" : ""} aria-pressed={mode === "replace"} onClick={() => setMode("replace")}>
              Replace the list
            </button>
          </div>
        )}
        {duplicates.length > 0 && (
          <label className="check">
            <input type="checkbox" checked={skipDuplicates} onChange={(e) => setSkipDuplicates(e.target.checked)} />
            Leave out possible duplicates
          </label>
        )}
        <button type="button" className="btn btn-primary" disabled={problems.length > 0 || toImport.length === 0 || state === "saving"} onClick={() => void runImport()}>
          {state === "saving" ? "Importing…" : `Import ${plural(toImport.length, "guest")}`}
        </button>
      </div>
      {phase && <p className="muted small" role="status" aria-live="polite">{phase}</p>}
      {onApi && guests.length > 0 && <p className="muted small">New guests are added to the {guests.length} already on the API; the API checks the rows again and skips duplicates it finds.</p>}
      {invalid.length > 0 && problems.length === 0 && (
        <p className="muted small">Rows with errors are not imported. Fix them in the downloaded file and upload it again.</p>
      )}
    </section>
  );
}

function GuestList({ guests, canEdit, onEdit }: { guests: Guest[]; canEdit: boolean; onEdit: (guest: Guest) => void }) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return guests;
    return guests.filter((g) => `${g.fullName} ${g.familyGroupId} ${g.relationshipToCouple}`.toLowerCase().includes(q));
  }, [guests, query]);

  if (guests.length === 0) return null;
  return (
    <section className="guest-list" aria-label="Guest list">
      <div className="guest-list-head">
        <h3>Guest list</h3>
        <input type="search" placeholder="Search name, family or relationship" aria-label="Search guests" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="muted small tabular">
          {filtered.length} of {guests.length}
        </span>
      </div>
      <div className="guest-table-wrap">
        <table className="guest-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Family group</th>
              <th>Relationship</th>
              <th>Age group</th>
              <th>Diet</th>
              <th title="Proposed field, not in the shared schema yet">Gender*</th>
              <th>Status</th>
              <th><span className="visually-hidden">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, 600).map((g) => (
              <tr key={g.id} className={g.status === "cancelled" ? "cancelled" : ""}>
                <td>
                  {g.fullName}
                  {g.isVip && <span className="badge badge-gold">VIP</span>}
                </td>
                <td className="muted">{g.familyGroupId}</td>
                <td className="muted">{g.relationshipToCouple}</td>
                <td>
                  <span className={`badge badge-age-${g.ageGroup}`}>{AGE_GROUP_LABELS[g.ageGroup]}</span>
                </td>
                <td>
                  <span className="badge">{DIETARY_LABELS[g.dietaryPreference]}</span>
                </td>
                <td className="muted">{GENDER_LABELS[g.gender ?? "unspecified"]}</td>
                <td className={g.status === "cancelled" ? "status-cancelled" : "muted"}>{g.status === "cancelled" ? "Cancelled" : "Attending"}</td>
                <td>{canEdit && <button type="button" className="link-button small" onClick={() => onEdit(g)} aria-label={`Edit ${g.fullName}`}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filtered.length > 600 && <p className="muted small">Showing the first 600; search to narrow the list.</p>}
      <p className="muted small">* Gender is a proposed field used only for the 3D figurines; it is not in the shared guest schema yet.</p>
    </section>
  );
}
