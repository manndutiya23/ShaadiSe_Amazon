import { lazy, Suspense, useEffect, useState } from "react";
import { seatCount } from "../../domain/geometry";
import { VENUE_TEMPLATES } from "../../mocks/demoVenue";
import { ObjectPalette } from "./ObjectPalette";
import { PropertiesPanel } from "./PropertiesPanel";
import { VenueEditor2D } from "./VenueEditor2D";
import { useVenueStore } from "./venueStore";

// Three.js is large; load it only when the 3D view is first shown.
const VenueScene3D = lazy(() => import("./VenueScene3D").then((m) => ({ default: m.VenueScene3D })));

type ViewMode = "2d" | "split" | "3d";

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

export function VenueWorkspace() {
  const { venue, saveState, save, dispatch, error, serviceMode, savedOnServer, missing, startVenue, frozenReason } = useVenueStore();
  const frozen = frozenReason !== null;
  const [view, setView] = useState<ViewMode>("split");
  const [templateId, setTemplateId] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        dispatch({ type: "deleteSelected" });
      } else if (e.key === "Escape") {
        dispatch({ type: "select", selection: null });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dispatch]);

  if (!venue && missing) {
    return (
      <section className="panel venue-missing" aria-labelledby="venue-missing-title">
        <p className="eyebrow">Venue</p>
        <h2 id="venue-missing-title">This event has no venue yet</h2>
        <p className="muted">Start from a template, then adjust it and save. Nothing is stored on the API until you click Save layout.</p>
        <div className="toolbar-group">
          <select aria-label="Venue template" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">Choose a template…</option>
            {VENUE_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <button type="button" className="btn btn-primary btn-small" disabled={!templateId} onClick={() => startVenue(templateId)}>Start this venue</button>
        </div>
      </section>
    );
  }

  if (!venue) {
    return <div className="panel">{saveState === "error" ? `Could not load the venue: ${error}` : "Loading venue…"}</div>;
  }

  const template = VENUE_TEMPLATES.find((t) => t.id === templateId);
  const saveLabel =
    saveState === "saving" ? "Saving…" : saveState === "unsaved" ? "Save layout" : saveState === "error" ? "Retry save" : "Saved";
  const saveNote =
    saveState === "error"
      ? `Save failed: ${error}`
      : !savedOnServer
        ? "New event: save to store this venue on the AWS API"
        : saveState === "unsaved"
          ? "Unsaved changes"
          : `v${venue.geometryVersion} · ${serviceMode === "mock" ? "stored in this browser (mock, no API yet)" : "saved to the AWS API"}`;

  const isSaving = saveState === "saving";

  return (
    <div className="venue-workspace" aria-busy={isSaving}>
      {isSaving && (
        <div className="saving-overlay" role="status" aria-live="polite">
          <div className="saving-card">
            <span className="spinner" aria-hidden="true" />
            <strong>Saving layout…</strong>
            <span className="muted">Editing is paused so no changes are lost.</span>
          </div>
        </div>
      )}
      <div className="venue-toolbar" inert={isSaving}>
        <div className="venue-title">
          <h2>{venue.name}</h2>
          <span className="muted tabular">
            {venue.dimensions.width} × {venue.dimensions.height} m · {venue.venueType} · {venue.tables.length} tables ·{" "}
            {seatCount(venue)} seats
          </span>
        </div>

        <div className="toolbar-group" hidden={frozen}>
          <select aria-label="Venue template" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">Start from a template…</option>
            {VENUE_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          {template && (
            <button
              type="button"
              className={saveState === "unsaved" ? "btn btn-warning btn-small" : "btn btn-ghost btn-small"}
              onClick={() => {
                dispatch({ type: "replace", venue: template.build() });
                setTemplateId("");
              }}
            >
              {saveState === "unsaved" ? "Replace (discard changes)" : "Load template"}
            </button>
          )}
        </div>

        <div className="segmented" role="group" aria-label="View mode">
          {(["2d", "split", "3d"] as const).map((mode) => (
            <button key={mode} type="button" className={view === mode ? "active" : ""} aria-pressed={view === mode} onClick={() => setView(mode)}>
              {mode === "2d" ? "2D plan" : mode === "3d" ? "3D walkthrough" : "Side by side"}
            </button>
          ))}
        </div>

        <div className="save-area">
          <span className={`save-note ${saveState}`}>{saveNote}</span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={frozen || saveState === "saved" || saveState === "saving"}
            onClick={() => void save()}
          >
            {saveLabel}
          </button>
        </div>
      </div>

      {frozen && (
        <p className="notice notice-warning venue-frozen" role="status">
          <strong>Venue locked.</strong> {frozenReason} You can still look around in 2D and 3D.
        </p>
      )}
      <div className="venue-body" inert={isSaving}>
        <div className="venue-side" inert={frozen}><ObjectPalette /></div>
        <div className={`venue-views view-${view}`}>
          {view !== "3d" && <VenueEditor2D />}
          {view !== "2d" && (
            <Suspense fallback={<div className="scene3d loading-panel">Loading 3D walkthrough…</div>}>
              <VenueScene3D />
            </Suspense>
          )}
        </div>
        <div className="venue-side" inert={frozen}><PropertiesPanel /></div>
      </div>
    </div>
  );
}
