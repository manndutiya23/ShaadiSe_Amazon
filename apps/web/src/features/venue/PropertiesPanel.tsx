import { useEffect, useState } from "react";
import { roundTo, seatCount } from "../../domain/geometry";
import { TABLE_CAPACITY_MAX, TABLE_CAPACITY_MIN, TABLE_SHAPES, type TableShape } from "../../domain/venue";
import { usePreviewSeating } from "../seating/previewSeating";
import { objectTypeLabel, TABLE_DEFAULTS } from "./objectStyles";
import { findSelected, useVenueStore, type ObjectPatch, type TablePatch } from "./venueStore";

interface NumberFieldProps {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  disabled?: boolean;
}

/** Number input that only commits valid values (on blur or Enter), so typing never fights the store. */
function NumberField({ label, value, onCommit, step = 0.1, min, max, suffix, disabled }: NumberFieldProps) {
  const [draft, setDraft] = useState(String(roundTo(value, 2)));
  useEffect(() => setDraft(String(roundTo(value, 2))), [value]);

  const commit = () => {
    const parsed = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(parsed)) {
      setDraft(String(roundTo(value, 2)));
      return;
    }
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, parsed));
    if (clamped !== value) onCommit(clamped);
    else setDraft(String(roundTo(value, 2)));
  };

  return (
    <label className="field">
      <span>{label}</span>
      <span className="field-input">
        <input
          type="number"
          inputMode="decimal"
          value={draft}
          step={step}
          min={min}
          max={max}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
        />
        {suffix && <em>{suffix}</em>}
      </span>
    </label>
  );
}

function TextField({ label, value, onCommit, maxLength }: { label: string; value: string; onCommit: (v: string) => void; maxLength: number }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) onCommit(trimmed);
    else setDraft(value);
  };
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="text"
        value={draft}
        maxLength={maxLength}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
    </label>
  );
}

export function PropertiesPanel() {
  const { venue, selection, dispatch } = useVenueStore();
  const seating = usePreviewSeating();
  if (!venue) return null;
  const selected = findSelected(venue, selection);
  const W = venue.dimensions.width;
  const H = venue.dimensions.height;

  if (!selected) {
    return (
      <aside className="properties" aria-label="Venue properties">
        <p className="eyebrow">Venue</p>
        <TextField label="Name" value={venue.name} maxLength={120} onCommit={(name) => dispatch({ type: "updateVenue", patch: { name } })} />
        <label className="field">
          <span>Setting</span>
          <select
            value={venue.venueType}
            onChange={(e) => dispatch({ type: "updateVenue", patch: { venueType: e.target.value as "indoor" | "outdoor" } })}
          >
            <option value="indoor">Indoor</option>
            <option value="outdoor">Outdoor</option>
          </select>
        </label>
        <div className="field-row">
          <NumberField label="Width" suffix="m" value={W} min={5} max={200} step={1} onCommit={(width) => dispatch({ type: "updateVenue", patch: { width } })} />
          <NumberField label="Depth" suffix="m" value={H} min={5} max={200} step={1} onCommit={(height) => dispatch({ type: "updateVenue", patch: { height } })} />
        </div>
        <dl className="summary-list">
          <div><dt>Tables</dt><dd className="tabular">{venue.tables.length}</dd></div>
          <div><dt>Seats</dt><dd className="tabular">{seatCount(venue)}</dd></div>
          <div><dt>Locked tables</dt><dd className="tabular">{venue.tables.filter((t) => t.locked).length}</dd></div>
          <div><dt>Venue elements</dt><dd className="tabular">{venue.objects.length}</dd></div>
          <div><dt>Geometry version</dt><dd className="tabular">v{venue.geometryVersion}</dd></div>
        </dl>
        <p className="hint">Select a table or element on the plan or in 3D to edit it.</p>
      </aside>
    );
  }

  if (selected.kind === "table") {
    const table = selected.item;
    const update = (patch: TablePatch) => dispatch({ type: "updateTable", id: table.id, patch });
    const round = table.shape === "round";
    return (
      <aside className="properties" aria-label="Table properties">
        <p className="eyebrow">Table</p>
        <TextField label="Label" value={table.label} maxLength={40} onCommit={(label) => update({ label })} />
        <label className="toggle">
          <input type="checkbox" checked={table.locked} onChange={(e) => update({ locked: e.target.checked })} />
          <span>{table.locked ? "Locked — position and size are fixed" : "Lock table in place"}</span>
        </label>
        <label className="field">
          <span>Shape</span>
          <select
            value={table.shape}
            disabled={table.locked}
            onChange={(e) => {
              const shape = e.target.value as TableShape;
              update({ shape, dimensions: { ...TABLE_DEFAULTS[shape].dimensions } });
            }}
          >
            {TABLE_SHAPES.map((shape) => (
              <option key={shape} value={shape}>
                {TABLE_DEFAULTS[shape].label}
              </option>
            ))}
          </select>
        </label>
        <NumberField
          label="Capacity"
          suffix="seats"
          value={table.capacity}
          step={1}
          min={TABLE_CAPACITY_MIN}
          max={TABLE_CAPACITY_MAX}
          disabled={table.locked}
          onCommit={(capacity) => update({ capacity })}
        />
        <div className="field-row">
          <NumberField label="X" suffix="m" value={table.position.x} min={0} max={W} disabled={table.locked} onCommit={(x) => update({ position: { ...table.position, x } })} />
          <NumberField label="Y" suffix="m" value={table.position.y} min={0} max={H} disabled={table.locked} onCommit={(y) => update({ position: { ...table.position, y } })} />
        </div>
        {round ? (
          <NumberField
            label="Diameter"
            suffix="m"
            value={table.dimensions.width}
            min={0.6}
            max={6}
            disabled={table.locked}
            onCommit={(d) => update({ dimensions: { width: d, height: d } })}
          />
        ) : (
          <div className="field-row">
            <NumberField label="Length" suffix="m" value={table.dimensions.width} min={0.4} max={30} disabled={table.locked} onCommit={(width) => update({ dimensions: { ...table.dimensions, width } })} />
            <NumberField label="Width" suffix="m" value={table.dimensions.height} min={0.4} max={30} disabled={table.locked} onCommit={(height) => update({ dimensions: { ...table.dimensions, height } })} />
          </div>
        )}
        <NumberField label="Rotation" suffix="°" value={table.rotationDegrees} step={15} min={-360} max={360} disabled={table.locked} onCommit={(rotationDegrees) => update({ rotationDegrees })} />
        <p className="hint">Chairs are placed automatically from shape, size and capacity.</p>
        {seating && (
          <div className="seated-list">
            <p className="eyebrow">{seating.source === "optimizer" ? "Seated here · optimizer proposal" : "Seated here · preview, not optimised"}</p>
            {(seating.byTable.get(table.id) ?? []).length === 0 ? (
              <p className="hint">No guests placed at this table.</p>
            ) : (
              <ol>
                {(seating.byTable.get(table.id) ?? []).map(({ guest }) => (
                  <li key={guest.id}>{guest.fullName}</li>
                ))}
              </ol>
            )}
          </div>
        )}
        <button type="button" className="btn btn-danger" disabled={table.locked} onClick={() => dispatch({ type: "deleteSelected" })}>
          Delete table
        </button>
      </aside>
    );
  }

  const object = selected.item;
  const update = (patch: ObjectPatch) => dispatch({ type: "updateObject", id: object.id, patch });
  return (
    <aside className="properties" aria-label="Venue element properties">
      <p className="eyebrow">{objectTypeLabel(object.type)}</p>
      <TextField label="Label" value={object.label ?? ""} maxLength={100} onCommit={(label) => update({ label })} />
      <div className="field-row">
        <NumberField label="X" suffix="m" value={object.position.x} min={0} max={W} onCommit={(x) => update({ position: { ...object.position, x } })} />
        <NumberField label="Y" suffix="m" value={object.position.y} min={0} max={H} onCommit={(y) => update({ position: { ...object.position, y } })} />
      </div>
      <div className="field-row">
        <NumberField label="Width" suffix="m" value={object.dimensions.width} min={0.2} max={W} onCommit={(width) => update({ dimensions: { ...object.dimensions, width } })} />
        <NumberField label="Depth" suffix="m" value={object.dimensions.height} min={0.2} max={H} onCommit={(height) => update({ dimensions: { ...object.dimensions, height } })} />
      </div>
      <NumberField label="Rotation" suffix="°" value={object.rotationDegrees} step={15} min={-360} max={360} onCommit={(rotationDegrees) => update({ rotationDegrees })} />
      <button type="button" className="btn btn-danger" onClick={() => dispatch({ type: "deleteSelected" })}>
        Delete {objectTypeLabel(object.type).toLowerCase()}
      </button>
    </aside>
  );
}
