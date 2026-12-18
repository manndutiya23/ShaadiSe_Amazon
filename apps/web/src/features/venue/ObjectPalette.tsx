import { VENUE_OBJECT_TYPES } from "../../domain/venue";
import { OBJECT_DEFAULTS, TABLE_DEFAULTS } from "./objectStyles";
import { useVenueStore } from "./venueStore";

const TABLE_CHOICES = ["round", "rectangular", "long"] as const;

export function ObjectPalette() {
  const { dispatch } = useVenueStore();
  return (
    <aside className="palette" aria-label="Add to venue">
      <p className="eyebrow">Add tables</p>
      <div className="palette-grid">
        {TABLE_CHOICES.map((shape) => (
          <button key={shape} type="button" className="palette-item" onClick={() => dispatch({ type: "addTable", shape })}>
            <span className={`swatch swatch-table swatch-${shape}`} aria-hidden />
            {TABLE_DEFAULTS[shape].label}
            <small>{TABLE_DEFAULTS[shape].capacity} seats</small>
          </button>
        ))}
      </div>
      <p className="eyebrow">Venue elements</p>
      <div className="palette-grid">
        {VENUE_OBJECT_TYPES.map((type) => (
          <button key={type} type="button" className="palette-item" onClick={() => dispatch({ type: "addObject", objectType: type })}>
            <span
              className="swatch"
              aria-hidden
              style={{ background: OBJECT_DEFAULTS[type].fill, borderColor: OBJECT_DEFAULTS[type].stroke }}
            />
            {OBJECT_DEFAULTS[type].label}
          </button>
        ))}
      </div>
      <ul className="hint-list">
        <li>Drag to move; drag the handles to resize or rotate</li>
        <li>Scroll to zoom; drag empty floor to pan</li>
        <li>Delete removes the selection; Esc clears it</li>
      </ul>
    </aside>
  );
}
