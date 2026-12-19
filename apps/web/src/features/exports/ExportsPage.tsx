import { useMemo, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SectionId } from "../../components/AppShell";
import type { Venue } from "../../domain/venue";
import { downloadCsv } from "../../lib/csv";
import { useGuestStore } from "../guests/guestStore";
import { useRevisions } from "../publish/revisionStore";
import { VenueMap } from "../publish/VenueMap";
import type { SeatingAssignment } from "../seating/optimizerClient";
import { pinChairs } from "../seating/previewSeating";
import { useSeatingOptimization } from "../seating/seatingStore";
import { useVenueStore } from "../venue/venueStore";

type SourceKey = "published" | "review" | "draft";

interface Row {
  name: string;
  family: string;
  table: string;
  tableId: string;
  tableOrder: number;
  seat: number | null;
}

interface Source {
  key: SourceKey;
  /** Shown on every export so nobody mistakes a draft for the final plan. */
  stamp: string;
  fileTag: string;
  venue: Venue;
  rows: Row[];
  unseated: string[];
}

function buildRows(venue: Venue, assignments: SeatingAssignment[], names: Map<string, { name: string; family: string }>): Row[] {
  const order = new Map(venue.tables.map((t, i) => [t.id, i]));
  const rows: Row[] = [];
  for (const a of assignments) {
    const who = names.get(a.guestId);
    const table = venue.tables.find((t) => t.id === a.tableId);
    if (!who || !table) continue;
    const chair = a.chairId ? table.chairs.findIndex((c) => c.id === a.chairId) : -1;
    rows.push({ name: who.name, family: who.family, table: table.label, tableId: table.id, tableOrder: order.get(table.id) ?? 0, seat: chair >= 0 ? chair + 1 : null });
  }
  return rows;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** Opens a print-ready page; the browser's print dialog saves it as PDF. No PDF library needed. */
function openPrint(title: string, stamp: string, body: string) {
  const win = window.open("", "_blank", "width=900,height=1100");
  if (!win) return false;
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page { size: A4; margin: 14mm; }
    body { font: 11pt/1.45 system-ui, "Segoe UI", sans-serif; color: #111; margin: 0; }
    header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 12px; }
    h1 { font-size: 16pt; margin: 0; } .stamp { font-weight: 700; } .draft { color: #b3261e; }
    table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 3px 6px; border-bottom: 1px solid #ddd; }
    th { font-size: 9pt; text-transform: uppercase; letter-spacing: .04em; } td.n { text-align: right; width: 3em; }
    .tables { columns: 2; column-gap: 16mm; } .tbl { break-inside: avoid; margin-bottom: 10px; } .tbl h2 { font-size: 11.5pt; margin: 0 0 2px; }
    .tbl ol { margin: 0; padding-left: 20px; } svg { width: 100%; height: auto; } .foot { margin-top: 10px; font-size: 9pt; color: #555; }
    .hint { font: 10pt system-ui; background: #fff8e1; padding: 8px 10px; margin-bottom: 10px; } @media print { .hint { display: none; } }
  </style></head><body><div class="hint">Use your browser's print dialog and choose “Save as PDF”.</div>
  <header><h1>${esc(title)}</h1><span class="stamp ${stamp.startsWith("DRAFT") ? "draft" : ""}">${esc(stamp)}</span></header>${body}
  <p class="foot">ShaadiSe · Aarav &amp; Ananya Wedding · generated ${esc(new Date().toLocaleString())} · synthetic demo data</p></body></html>`);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
  return true;
}

export function ExportsPage({ onNavigate }: { onNavigate: (s: SectionId) => void }) {
  const { venue } = useVenueStore();
  const { guests } = useGuestStore();
  const { result, isStale } = useSeatingOptimization();
  const { published, inReview } = useRevisions();
  const [choice, setChoice] = useState<SourceKey>(published ? "published" : inReview ? "review" : "draft");
  const [message, setMessage] = useState<string | null>(null);

  const sources = useMemo(() => {
    const out: Partial<Record<SourceKey, Source>> = {};
    for (const [key, item] of [["published", published], ["review", inReview]] as const) {
      if (!item) continue;
      const names = new Map(item.snapshot.guests.map((g) => [g.id, { name: g.fullName, family: g.familyGroupId }]));
      const seated = new Set(item.snapshot.assignments.map((a) => a.guestId));
      out[key] = {
        key,
        stamp: key === "published" ? `Published plan · revision ${item.revision.revisionNumber}` : `DRAFT · revision ${item.revision.revisionNumber} in review, not published`,
        fileTag: key === "published" ? `published-r${item.revision.revisionNumber}` : `DRAFT-r${item.revision.revisionNumber}`,
        venue: item.snapshot.venue,
        rows: buildRows(item.snapshot.venue, item.snapshot.assignments, names),
        unseated: item.snapshot.guests.filter((g) => !seated.has(g.id)).map((g) => g.fullName),
      };
    }
    if (venue && result) {
      const active = guests.filter((g) => g.status === "active");
      const names = new Map(active.map((g) => [g.id, { name: g.fullName, family: g.familyGroupId }]));
      const seated = new Set(result.assignments.map((a) => a.guestId));
      out.draft = {
        key: "draft",
        stamp: `DRAFT · current planner proposal, not published${isStale ? " (out of date)" : ""}`,
        fileTag: "DRAFT-current",
        venue,
        rows: buildRows(venue, pinChairs(venue, result.assignments.filter((a) => names.has(a.guestId))), names),
        unseated: active.filter((g) => !seated.has(g.id)).map((g) => g.fullName),
      };
    }
    return out;
  }, [published, inReview, venue, result, guests, isStale]);

  const source = sources[choice] ?? sources.published ?? sources.review ?? sources.draft;
  const alpha = useMemo(() => (source ? [...source.rows].sort((a, b) => a.name.localeCompare(b.name)) : []), [source]);
  const byTable = useMemo(() => (source ? [...source.rows].sort((a, b) => a.tableOrder - b.tableOrder || (a.seat ?? 999) - (b.seat ?? 999) || a.name.localeCompare(b.name)) : []), [source]);

  if (!source) {
    return (
      <div className="seating-page">
        <header className="seating-header"><div><p className="eyebrow">Exports</p><h2>Exports</h2></div></header>
        <section className="panel seating-empty">
          <h3>Nothing to export yet</h3>
          <p className="muted">Generate a seating proposal first. Exports can come from the published plan or, on request, from the current draft.</p>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate("seating")}>Open the planner</button>
        </section>
      </div>
    );
  }

  const seatText = (r: Row) => (r.seat ? String(r.seat) : "");
  const printed = (ok: boolean) => setMessage(ok ? null : "The print window was blocked. Allow pop-ups for this site and try again.");
  const tableGroups = () => {
    const groups = new Map<string, Row[]>();
    for (const r of byTable) groups.set(r.tableId, [...(groups.get(r.tableId) ?? []), r]);
    return groups;
  };

  const exportsList = [
    {
      title: "Venue seating chart",
      detail: "Visual plan with every table and how many guests sit there.",
      pdf: () => {
        const counts = new Map<string, number>();
        for (const r of source.rows) counts.set(r.tableId, (counts.get(r.tableId) ?? 0) + 1);
        const notes = new Map(source.venue.tables.map((t) => [t.id, `${counts.get(t.id) ?? 0}/${t.capacity}`]));
        const svg = renderToStaticMarkup(<VenueMap venue={source.venue} tableNotes={notes} theme="print" title={`${source.venue.name} seating chart`} />);
        printed(openPrint(`${source.venue.name} · seating chart`, source.stamp, svg));
      },
    },
    {
      title: "Guest list, A to Z",
      detail: "Every seated guest with their table and seat, for the welcome desk.",
      csv: () => downloadCsv(`shaadise-guests-a-z-${source.fileTag}.csv`, [["Name", "Table", "Seat", "Family group", "Plan"], ...alpha.map((r) => [r.name, r.table, seatText(r), r.family, source.stamp])]),
      pdf: () => printed(openPrint("Guest list, A to Z", source.stamp, `<table><thead><tr><th>Name</th><th>Table</th><th>Seat</th><th>Family group</th></tr></thead><tbody>${alpha.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.table)}</td><td>${esc(seatText(r))}</td><td>${esc(r.family)}</td></tr>`).join("")}</tbody></table>${source.unseated.length ? `<p><strong>No seat yet (${source.unseated.length}):</strong> ${esc(source.unseated.join(", "))}</p>` : ""}`)),
    },
    {
      title: "Table-wise guest list",
      detail: "One block per table with seat numbers, for ushers and table cards.",
      csv: () => downloadCsv(`shaadise-guests-by-table-${source.fileTag}.csv`, [["Table", "Seat", "Name", "Family group", "Plan"], ...byTable.map((r) => [r.table, seatText(r), r.name, r.family, source.stamp])]),
      pdf: () => printed(openPrint("Guest list by table", source.stamp, `<div class="tables">${[...tableGroups()].map(([, rows]) => `<div class="tbl"><h2>${esc(rows[0].table)} · ${rows.length}</h2><ol>${rows.map((r) => `<li>${esc(r.name)}${r.seat ? ` <small>(seat ${r.seat})</small>` : ""}</li>`).join("")}</ol></div>`).join("")}</div>`)),
    },
  ];

  return (
    <div className="seating-page">
      <header className="seating-header">
        <div>
          <p className="eyebrow">Operational outputs</p>
          <h2>Exports</h2>
          <p className="muted">PDFs open in a print window: choose “Save as PDF”. Every file says whether it is the published plan or a draft.</p>
        </div>
      </header>

      <section className="panel seating-config">
        <div className="seating-config-copy">
          <p className="eyebrow">Export from</p>
          <div className="segmented" role="radiogroup" aria-label="Export from">
            {(["published", "review", "draft"] as const).map((key) => (
              <button key={key} type="button" role="radio" aria-checked={source.key === key} disabled={!sources[key]} className={source.key === key ? "active" : ""} onClick={() => setChoice(key)}>
                {key === "published" ? "Published plan" : key === "review" ? "Revision in review" : "Current draft"}
              </button>
            ))}
          </div>
          <p className={`small ${source.stamp.startsWith("DRAFT") ? "text-warning" : "muted"}`}>{source.stamp} · {source.rows.length} seated{source.unseated.length ? ` · ${source.unseated.length} without a seat` : ""}</p>
        </div>
      </section>
      {message && <p className="notice notice-error small">{message}</p>}

      <div className="export-grid">
        {exportsList.map((e) => (
          <article key={e.title} className="panel export-card">
            <h3>{e.title}</h3>
            <p className="muted small">{e.detail}</p>
            <div className="seating-actions">
              <button type="button" className="btn btn-primary btn-small" onClick={e.pdf}>PDF</button>
              {e.csv && <button type="button" className="btn btn-ghost btn-small" onClick={e.csv}>CSV</button>}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
