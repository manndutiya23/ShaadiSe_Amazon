import { useCallback, useEffect, useMemo, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SectionId } from "../../components/AppShell";
import type { Venue } from "../../domain/venue";
import { downloadCsv } from "../../lib/csv";
import { useApiTarget } from "../../lib/apiTarget";
import { useEventContext } from "../../lib/eventContext";
import { useGuestStore } from "../guests/guestStore";
import { useRevisions } from "../publish/revisionStore";
import { VenueMap } from "../publish/VenueMap";
import type { SeatingAssignment } from "../seating/optimizerClient";
import { pinChairs } from "../seating/previewSeating";
import { useSeatingOptimization } from "../seating/seatingStore";
import { useVenueStore } from "../venue/venueStore";
import { canvasesToPdf } from "./pdfExport";

type SourceKey = "published" | "review" | "draft";
type ExportType = "venue_chart" | "guest_list_alpha" | "guest_list_tablewise";
type ExportFormat = "pdf" | "csv";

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
  stamp: string;
  fileTag: string;
  venue: Venue;
  rows: Row[];
  unseated: string[];
}
interface ApiSource {
  event: { id: string; name: string };
  sourceType: SourceKey;
  sourceStamp: string;
  fileTag: string;
  revision: { id: string; revisionNumber: number; status: string; version: number };
  venue: Venue;
  guests: Array<{ id: string; fullName: string; familyGroupId: string }>;
  assignments: SeatingAssignment[];
}
interface StoredExport {
  id: string;
  status: "pending_upload" | "ready";
  exportType: ExportType;
  format: ExportFormat;
  fileName: string;
  fileSizeBytes: number;
  sourceStamp: string;
  createdAt: string;
  expiresAt: string;
}
interface ApiError { error?: { message?: string } }

function buildRows(venue: Venue, assignments: SeatingAssignment[], names: Map<string, { name: string; family: string }>): Row[] {
  const order = new Map(venue.tables.map((table, index) => [table.id, index]));
  const rows: Row[] = [];
  for (const assignment of assignments) {
    const who = names.get(assignment.guestId);
    const table = venue.tables.find((item) => item.id === assignment.tableId);
    if (!who || !table) continue;
    const chair = assignment.chairId ? table.chairs.findIndex((item) => item.id === assignment.chairId) : -1;
    rows.push({
      name: who.name, family: who.family, table: table.label, tableId: table.id,
      tableOrder: order.get(table.id) ?? 0, seat: chair >= 0 ? chair + 1 : null,
    });
  }
  return rows;
}
const esc = (value: string) => value.replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character] as string);

/** Local-mode PDF path; AWS mode creates a downloadable PDF and stores it in S3. */
function openPrint(title: string, stamp: string, body: string, eventName: string) {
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
  <p class="foot">ShaadiSe · ${esc(eventName)} · generated ${esc(new Date().toLocaleString())}</p></body></html>`);
  win.document.close();
  win.focus();
  window.setTimeout(() => win.print(), 300);
  return true;
}
function canvasPage(): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = 1240;
  canvas.height = 1754;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The browser could not create a PDF canvas.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#171717";
  context.textBaseline = "alphabetic";
  context.font = '26px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
  return { canvas, context };
}
function fitText(context: CanvasRenderingContext2D, value: string, width: number): string {
  if (context.measureText(value).width <= width) return value;
  let text = value;
  while (text.length > 1 && context.measureText(text + "…").width > width) text = text.slice(0, -1);
  return text + "…";
}
function drawPageHeader(context: CanvasRenderingContext2D, title: string, eventName: string, source: Source, page: number, total: number): number {
  context.fillStyle = "#222222";
  context.font = 'bold 38px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
  context.fillText(fitText(context, title, 900), 64, 92);
  context.font = '24px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
  context.fillStyle = "#555555";
  context.fillText(fitText(context, eventName, 850), 64, 137);
  context.font = 'bold 22px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
  context.fillStyle = source.stamp.startsWith("DRAFT") ? "#9d2424" : "#315d43";
  context.fillText(fitText(context, source.stamp, 1060), 64, 184);
  context.strokeStyle = "#b8b8b8";
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(64, 210);
  context.lineTo(1176, 210);
  context.stroke();
  context.font = '18px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
  context.fillStyle = "#666666";
  context.fillText("Generated " + new Date().toLocaleString(), 64, 1690);
  context.textAlign = "right";
  context.fillText("Page " + page + " of " + total, 1176, 1690);
  context.textAlign = "left";
  return 260;
}
function drawGridHeader(context: CanvasRenderingContext2D, includeFamily = true): number {
  context.font = 'bold 20px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
  context.fillStyle = "#555555";
  context.fillText("Guest name", 70, 254);
  context.fillText("Table", 570, 254);
  context.fillText("Seat", 820, 254);
  if (includeFamily) context.fillText("Family group", 930, 254);
  context.strokeStyle = "#aaaaaa";
  context.beginPath();
  context.moveTo(64, 270);
  context.lineTo(1176, 270);
  context.stroke();
  return 305;
}
function drawGuestGridRow(context: CanvasRenderingContext2D, row: Row, y: number) {
  context.font = '19px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
  context.fillStyle = "#222222";
  context.fillText(fitText(context, row.name, 465), 70, y);
  context.fillText(fitText(context, row.table, 220), 570, y);
  context.fillText(row.seat === null ? "—" : String(row.seat), 820, y);
  context.fillText(fitText(context, row.family, 220), 930, y);
  context.strokeStyle = "#e5e5e5";
  context.beginPath();
  context.moveTo(64, y + 13);
  context.lineTo(1176, y + 13);
  context.stroke();
}
function csvCell(value: string): string {
  // Prevent guest-controlled values from becoming spreadsheet formulas.
  const safe = /^[\\u0000-\\u0020]*[=+@-]/.test(value) ? "'" + value : value;
  return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}
function csvBlob(rows: string[][]): Blob {
  return new Blob(["\ufeff" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n"], { type: "text/csv" });
}
function hexSha256(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes)).map((value) => value.toString(16).padStart(2, "0")).join("");
}
async function svgImage(markup: string): Promise<HTMLImageElement> {
  const source = markup.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="1200" ');
  const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The seating chart could not be rendered for PDF export."));
      image.src = url;
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function buildPdf(type: ExportType, source: Source, eventName: string, alpha: Row[], byTable: Row[]): Promise<Blob> {
  const pages: HTMLCanvasElement[] = [];
  if (type === "venue_chart") {
    const { canvas, context } = canvasPage();
    drawPageHeader(context, "Venue seating chart", eventName, source, 1, 1);
    const counts = new Map<string, number>();
    for (const row of source.rows) counts.set(row.tableId, (counts.get(row.tableId) ?? 0) + 1);
    const notes = new Map(source.venue.tables.map((table) => [table.id, String(counts.get(table.id) ?? 0) + "/" + table.capacity]));
    const svg = renderToStaticMarkup(<VenueMap venue={source.venue} tableNotes={notes} theme="print" title={source.venue.name + " seating chart"} />);
    const image = await svgImage(svg);
    const scale = Math.min(1080 / image.width, 1250 / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    context.drawImage(image, (canvas.width - width) / 2, 270 + (1260 - height) / 2, width, height);
    if (source.unseated.length) {
      context.font = '20px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
      context.fillStyle = "#8d3030";
      context.fillText(source.unseated.length + " active guest(s) do not have a seat in this revision.", 70, 1585);
    }
    pages.push(canvas);
    return canvasesToPdf(pages);
  }

  if (type === "guest_list_alpha") {
    const pageSize = 37;
    const seatedPages = Math.max(1, Math.ceil(alpha.length / pageSize));
    const unseatedPages = Math.ceil(source.unseated.length / 40);
    const total = seatedPages + unseatedPages;
    for (let page = 0; page < seatedPages; page += 1) {
      const { canvas, context } = canvasPage();
      let y = drawPageHeader(context, "Guest list · A to Z", eventName, source, page + 1, total);
      y = drawGridHeader(context);
      for (const row of alpha.slice(page * pageSize, (page + 1) * pageSize)) {
        drawGuestGridRow(context, row, y);
        y += 35;
      }
      pages.push(canvas);
    }
    for (let page = 0; page < unseatedPages; page += 1) {
      const { canvas, context } = canvasPage();
      drawPageHeader(context, "Guests without a seat", eventName, source, seatedPages + page + 1, total);
      context.font = '21px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
      context.fillStyle = "#8d3030";
      source.unseated.slice(page * 40, (page + 1) * 40).forEach((name, index) => {
        context.fillText(fitText(context, name, 1050), 70, 270 + index * 32);
      });
      pages.push(canvas);
    }
    return canvasesToPdf(pages);
  }

  const groups = new Map<string, Row[]>();
  for (const row of byTable) groups.set(row.tableId, [...(groups.get(row.tableId) ?? []), row]);
  const chunks: Array<Array<{ kind: "heading" | "guest"; text: string; row?: Row }>> = [];
  let current: Array<{ kind: "heading" | "guest"; text: string; row?: Row }> = [];
  for (const rows of groups.values()) {
    const next = [{ kind: "heading" as const, text: rows[0].table + " · " + rows.length + " guest(s)" },
      ...rows.map((row) => ({ kind: "guest" as const, text: row.name, row }))];
    if (current.length + next.length > 39 && current.length > 0) {
      chunks.push(current);
      current = [];
    }
    current.push(...next);
  }
  if (current.length) chunks.push(current);
  if (!chunks.length) chunks.push([]);
  const unseatedPages = Math.ceil(source.unseated.length / 40);
  const total = chunks.length + unseatedPages;
  chunks.forEach((chunk, page) => {
    const { canvas, context } = canvasPage();
    let y = drawPageHeader(context, "Table-wise guest list", eventName, source, page + 1, total);
    for (const item of chunk) {
      if (item.kind === "heading") {
        context.fillStyle = "#315d43";
        context.font = 'bold 23px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
        context.fillText(fitText(context, item.text, 1050), 70, y);
      } else if (item.row) {
        context.fillStyle = "#222222";
        context.font = '19px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
        const seat = item.row.seat === null ? "" : " · seat " + item.row.seat;
        context.fillText(fitText(context, item.row.name + seat + " · " + item.row.family, 1020), 95, y);
      }
      y += item.kind === "heading" ? 36 : 29;
    }
    pages.push(canvas);
  });
  for (let page = 0; page < unseatedPages; page += 1) {
    const { canvas, context } = canvasPage();
    drawPageHeader(context, "Guests without a seat", eventName, source, chunks.length + page + 1, total);
    context.font = '21px "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif';
    context.fillStyle = "#8d3030";
    source.unseated.slice(page * 40, (page + 1) * 40).forEach((name, index) => {
      context.fillText(fitText(context, name, 1050), 70, 270 + index * 32);
    });
    pages.push(canvas);
  }
  return canvasesToPdf(pages);
}
async function readJson<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null) as (T & ApiError) | null;
  if (!response.ok || !payload) {
    throw new Error(payload && "error" in payload && payload.error?.message
      ? payload.error.message : "Request failed (HTTP " + response.status + ").");
  }
  return payload as T;
}
interface ApiError { error?: { message?: string } }
interface CreateUploadResponse {
  export: { id: string; fileName: string };
  upload: { url: string; method: "PUT"; headers: Record<string, string> };
}
interface ExportHistoryResponse { exports: StoredExport[]; count: number }

export function ExportsPage({ onNavigate }: { onNavigate: (s: SectionId) => void }) {
  const api = useApiTarget();
  const eventId = useEventContext().event?.eventId ?? "";
  const { venue } = useVenueStore();
  const { guests } = useGuestStore();
  const { result, isStale } = useSeatingOptimization();
  const { published, inReview } = useRevisions();
  const [choice, setChoice] = useState<SourceKey>(() => api.mode === "aws" ? "published" : published ? "published" : inReview ? "review" : "draft");
  const [message, setMessage] = useState<string | null>(null);
  const [messageTone, setMessageTone] = useState<"success" | "error">("success");
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [apiSource, setApiSource] = useState<ApiSource | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [history, setHistory] = useState<StoredExport[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [busyExport, setBusyExport] = useState<string | null>(null);
  const [busyDownload, setBusyDownload] = useState<string | null>(null);

  const requestJson = useCallback(async <T,>(path: string, init?: RequestInit) => {
    return readJson<T>(await api.request(path, init));
  }, [api.request]);

  useEffect(() => {
    if (api.mode !== "aws") {
      setApiSource(null);
      setSourceError(null);
      setHistory([]);
      return;
    }
    let active = true;
    setApiSource(null);
    setSourceError(null);
    setSourceLoading(true);
    void requestJson<ApiSource>("/events/" + eventId + "/exports/source?source=" + choice)
      .then((value) => { if (active) setApiSource(value); })
      .catch((caught: unknown) => { if (active) setSourceError(caught instanceof Error ? caught.message : "Could not load the export source."); })
      .finally(() => { if (active) setSourceLoading(false); });
    return () => { active = false; };
  }, [api.mode, eventId, choice, requestJson]);

  useEffect(() => {
    if (api.mode !== "aws") return;
    let active = true;
    setHistoryLoading(true);
    void requestJson<ExportHistoryResponse>("/events/" + eventId + "/exports")
      .then((value) => { if (active) setHistory(value.exports ?? []); })
      .catch((caught: unknown) => { if (active) setSourceError(caught instanceof Error ? caught.message : "Could not load stored exports."); })
      .finally(() => { if (active) setHistoryLoading(false); });
    return () => { active = false; };
  }, [api.mode, eventId, requestJson, historyVersion]);

  const localSources = useMemo(() => {
    const out: Partial<Record<SourceKey, Source>> = {};
    for (const [key, item] of [["published", published], ["review", inReview]] as const) {
      if (!item) continue;
      const names = new Map(item.snapshot.guests.map((guest) => [guest.id, { name: guest.fullName, family: guest.familyGroupId }]));
      const seated = new Set(item.snapshot.assignments.map((assignment) => assignment.guestId));
      out[key] = {
        key,
        stamp: key === "published" ? "Published plan · revision " + item.revision.revisionNumber
          : "DRAFT · revision " + item.revision.revisionNumber + " in review, not published",
        fileTag: key === "published" ? "published-r" + item.revision.revisionNumber : "DRAFT-r" + item.revision.revisionNumber,
        venue: item.snapshot.venue,
        rows: buildRows(item.snapshot.venue, item.snapshot.assignments, names),
        unseated: item.snapshot.guests.filter((guest) => !seated.has(guest.id)).map((guest) => guest.fullName),
      };
    }
    if (venue && result) {
      const activeGuests = guests.filter((guest) => guest.status === "active");
      const names = new Map(activeGuests.map((guest) => [guest.id, { name: guest.fullName, family: guest.familyGroupId }]));
      const seated = new Set(result.assignments.map((assignment) => assignment.guestId));
      out.draft = {
        key: "draft",
        stamp: "DRAFT · current planner proposal, not published" + (isStale ? " (out of date)" : ""),
        fileTag: "DRAFT-current",
        venue,
        rows: buildRows(venue, pinChairs(venue, result.assignments.filter((assignment) => names.has(assignment.guestId))), names),
        unseated: activeGuests.filter((guest) => !seated.has(guest.id)).map((guest) => guest.fullName),
      };
    }
    return out;
  }, [published, inReview, venue, result, guests, isStale]);

  const source = useMemo<Source | null>(() => {
    if (api.mode === "aws") {
      if (!apiSource) return null;
      const names = new Map(apiSource.guests.map((guest) => [guest.id, { name: guest.fullName, family: guest.familyGroupId }]));
      const seated = new Set(apiSource.assignments.map((assignment) => assignment.guestId));
      return {
        key: apiSource.sourceType, stamp: apiSource.sourceStamp, fileTag: apiSource.fileTag,
        venue: apiSource.venue, rows: buildRows(apiSource.venue, apiSource.assignments, names),
        unseated: apiSource.guests.filter((guest) => !seated.has(guest.id)).map((guest) => guest.fullName),
      };
    }
    return localSources[choice] ?? localSources.published ?? localSources.review ?? localSources.draft ?? null;
  }, [api.mode, apiSource, localSources, choice]);

  const alpha = useMemo(() => source ? [...source.rows].sort((a, b) => a.name.localeCompare(b.name)) : [], [source]);
  const byTable = useMemo(() => source ? [...source.rows].sort((a, b) =>
    a.tableOrder - b.tableOrder || (a.seat ?? 999) - (b.seat ?? 999) || a.name.localeCompare(b.name)) : [], [source]);
  const seatText = (row: Row) => row.seat === null ? "" : String(row.seat);
  const tableGroups = () => {
    const groups = new Map<string, Row[]>();
    for (const row of byTable) groups.set(row.tableId, [...(groups.get(row.tableId) ?? []), row]);
    return groups;
  };

  const localExports = source ? [
    {
      key: "venue_chart" as const,
      title: "Venue seating chart",
      detail: "Visual plan with every table and how many guests sit there.",
      pdf: () => {
        const counts = new Map<string, number>();
        for (const row of source.rows) counts.set(row.tableId, (counts.get(row.tableId) ?? 0) + 1);
        const notes = new Map(source.venue.tables.map((table) => [table.id, String(counts.get(table.id) ?? 0) + "/" + table.capacity]));
        const svg = renderToStaticMarkup(<VenueMap venue={source.venue} tableNotes={notes} theme="print" title={source.venue.name + " seating chart"} />);
        const ok = openPrint(source.venue.name + " · seating chart", source.stamp, svg, "ShaadiSe event");
        setMessageTone(ok ? "success" : "error");
        setMessageTone(ok ? "success" : "error");
        setMessage(ok ? null : "The print window was blocked. Allow pop-ups for this site and try again.");
      },
    },
    {
      key: "guest_list_alpha" as const,
      title: "Guest list, A to Z",
      detail: "Every seated guest with their table and seat, for the welcome desk.",
      pdf: () => {
        const body = "<table><thead><tr><th>Name</th><th>Table</th><th>Seat</th><th>Family group</th></tr></thead><tbody>" +
          alpha.map((row) => "<tr><td>" + esc(row.name) + "</td><td>" + esc(row.table) + "</td><td>" + esc(seatText(row)) + "</td><td>" + esc(row.family) + "</td></tr>").join("") +
          "</tbody></table>" + (source.unseated.length ? "<p><strong>No seat yet (" + source.unseated.length + "):</strong> " + esc(source.unseated.join(", ")) + "</p>" : "");
        const ok = openPrint("Guest list, A to Z", source.stamp, body, "ShaadiSe event");
        setMessageTone(ok ? "success" : "error");
        setMessageTone(ok ? "success" : "error");
        setMessage(ok ? null : "The print window was blocked. Allow pop-ups for this site and try again.");
      },
      csv: () => downloadCsv("shaadise-guests-a-z-" + source.fileTag + ".csv", [
        ["Name", "Table", "Seat", "Family group", "Plan"],
        ...alpha.map((row) => [row.name, row.table, seatText(row), row.family, source.stamp]),
      ]),
    },
    {
      key: "guest_list_tablewise" as const,
      title: "Table-wise guest list",
      detail: "One block per table with seat numbers, for ushers and table cards.",
      pdf: () => {
        const body = "<div class='tables'>" + [...tableGroups()].map(([, rows]) =>
          "<div class='tbl'><h2>" + esc(rows[0].table) + " · " + rows.length + "</h2><ol>" +
          rows.map((row) => "<li>" + esc(row.name) + (row.seat ? " <small>(seat " + row.seat + ")</small>" : "") + "</li>").join("") +
          "</ol></div>").join("") + "</div>";
        const ok = openPrint("Guest list by table", source.stamp, body, "ShaadiSe event");
        setMessageTone(ok ? "success" : "error");
        setMessageTone(ok ? "success" : "error");
        setMessage(ok ? null : "The print window was blocked. Allow pop-ups for this site and try again.");
      },
      csv: () => downloadCsv("shaadise-guests-by-table-" + source.fileTag + ".csv", [
        ["Table", "Seat", "Name", "Family group", "Plan"],
        ...byTable.map((row) => [row.table, seatText(row), row.name, row.family, source.stamp]),
      ]),
    },
  ] : [];

  const createCsvFile = (type: ExportType): Blob => {
    if (!source) throw new Error("Choose a seating revision before exporting.");
    if (type === "guest_list_alpha") {
      return csvBlob([
        ["Name", "Table", "Seat", "Family group", "Assignment status", "Plan"],
        ...alpha.map((row) => [row.name, row.table, seatText(row), row.family, "Seated", source.stamp]),
        ...source.unseated.map((name) => [name, "", "", "", "Unseated", source.stamp]),
      ]);
    }
    if (type === "guest_list_tablewise") {
      return csvBlob([
        ["Table", "Seat", "Name", "Family group", "Assignment status", "Plan"],
        ...byTable.map((row) => [row.table, seatText(row), row.name, row.family, "Seated", source.stamp]),
        ...source.unseated.map((name) => ["", "", name, "", "Unseated", source.stamp]),
      ]);
    }
    throw new Error("The venue chart is PDF-only.");
  };

  const createPdfFile = (type: ExportType): Promise<Blob> => {
    if (!source) throw new Error("Choose a seating revision before exporting.");
    return buildPdf(type, source, apiSource?.event.name ?? "ShaadiSe event", alpha, byTable);
  };

  const createAndStore = async (type: ExportType, format: ExportFormat) => {
    if (!source || !apiSource) {
      setMessageTone("error");
      setMessage("Load a persisted AWS seating revision before creating a stored export.");
      return;
    }
    const key = type + ":" + format;
    setBusyExport(key);
    setMessage(null);
    try {
      const file = format === "csv" ? createCsvFile(type) : await createPdfFile(type);
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const checksum = hexSha256(digest);
      const reservation = await requestJson<CreateUploadResponse>("/events/" + eventId + "/exports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceType: apiSource.sourceType,
          revisionId: apiSource.revision.id,
          revisionVersion: apiSource.revision.version,
          exportType: type,
          format,
          fileSizeBytes: file.size,
          sha256: checksum,
        }),
      });
      const uploadResponse = await fetch(reservation.upload.url, {
        method: "PUT",
        headers: reservation.upload.headers,
        body: file,
        credentials: "omit",
        mode: "cors",
      });
      if (!uploadResponse.ok) throw new Error("S3 upload failed (HTTP " + uploadResponse.status + "). The export remains pending; retry generation.");
      await requestJson<{ export: { status: string } }>("/events/" + eventId + "/exports/" + reservation.export.id, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "complete" }),
      });
      setMessageTone("success");
      setMessage(reservation.export.fileName + " has been stored securely and is ready to download.");
      setHistoryVersion((version) => version + 1);
    } catch (caught) {
      setMessageTone("error");
      setMessage(caught instanceof Error ? caught.message : "Could not generate and store the export.");
    } finally {
      setBusyExport(null);
    }
  };

  const downloadStored = async (exportId: string) => {
    setBusyDownload(exportId);
    setMessage(null);
    try {
      const result = await requestJson<{ download: { url: string } }>("/events/" + eventId + "/exports/" + exportId);
      window.location.assign(result.download.url);
    } catch (caught) {
      setMessageTone("error");
      setMessage(caught instanceof Error ? caught.message : "Could not create a download link.");
    } finally {
      setBusyDownload(null);
    }
  };

  const renderCards = () => {
    const cards = [
      { key: "venue_chart" as const, title: "Venue seating chart", detail: "Visual plan with every table and how many guests sit there.", formats: ["pdf"] as ExportFormat[] },
      { key: "guest_list_alpha" as const, title: "Guest list, A to Z", detail: "Alphabetical assignment list for the welcome desk.", formats: ["pdf", "csv"] as ExportFormat[] },
      { key: "guest_list_tablewise" as const, title: "Table-wise guest list", detail: "One block per table for ushers and table cards.", formats: ["pdf", "csv"] as ExportFormat[] },
    ];
    return (
      <div className="export-grid">
        {cards.map((card) => {
          const local = localExports.find((entry) => entry.key === card.key);
          return (
            <article key={card.key} className="panel export-card">
              <h3>{card.title}</h3>
              <p className="muted small">{card.detail}</p>
              <div className="seating-actions">
                {card.formats.map((format) => {
                  const busyKey = card.key + ":" + format;
                  return (
                    <button key={format} type="button" className={format === "pdf" ? "btn btn-primary btn-small" : "btn btn-ghost btn-small"}
                      disabled={!source || busyExport !== null}
                      onClick={() => {
                        if (api.mode === "aws") void createAndStore(card.key, format);
                        else if (format === "pdf") local?.pdf();
                        else local?.csv?.();
                      }}>
                      {busyExport === busyKey ? "Generating…" : format.toUpperCase() + (api.mode === "aws" ? " · Store" : "")}
                    </button>
                  );
                })}
              </div>
            </article>
          );
        })}
      </div>
    );
  };

  return (
    <div className="seating-page">
      <header className="seating-header">
        <div>
          <p className="eyebrow">Operational outputs</p>
          <h2>Exports</h2>
          <p className="muted">
            {api.mode === "aws"
              ? "Generate PDFs and CSVs from a persisted seating revision and store them privately in S3."
              : "PDFs open in a print window: choose “Save as PDF”. Every file says whether it is the published plan or a draft."}
          </p>
        </div>
      </header>

      <section className="panel seating-config">
        <div className="seating-config-copy">
          <p className="eyebrow">Export from</p>
          <div className="segmented" role="radiogroup" aria-label="Export from">
            {(["published", "review", "draft"] as const).map((key) => (
              <button key={key} type="button" role="radio" aria-checked={choice === key}
                disabled={api.mode === "local" && !localSources[key]}
                className={choice === key ? "active" : ""}
                onClick={() => setChoice(key)}>
                {key === "published" ? "Published plan" : key === "review" ? "Revision in review" : "Current draft"}
              </button>
            ))}
          </div>
          {source ? (
            <p className={"small " + (source.stamp.startsWith("DRAFT") ? "text-warning" : "muted")}>
              {source.stamp} · {source.rows.length} seated{source.unseated.length ? " · " + source.unseated.length + " without a seat" : ""}
            </p>
          ) : (
            <p className="muted small">{api.mode === "aws" ? (sourceLoading ? "Loading the persisted seating revision…" : sourceError ?? "No seating source is available for this choice.") : "Generate or publish a seating plan first."}</p>
          )}
        </div>
      </section>

      {message && <p className={"notice notice-" + messageTone + " small"} role="status">{message}</p>}
      {api.mode === "aws" && sourceError && <p className="notice notice-error small" role="alert">{sourceError}</p>}
      {api.mode === "local" && !source && (
        <section className="panel seating-empty">
          <h3>Nothing to export yet</h3>
          <p className="muted">Generate a seating proposal first. Exports can come from the published plan or, on request, from the current draft.</p>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate("seating")}>Open the planner</button>
        </section>
      )}

      {renderCards()}

      {api.mode === "aws" && (
        <section className="panel export-history">
          <div className="guest-invitations-head">
            <div>
              <p className="eyebrow">Private S3 storage</p>
              <h3>Stored exports</h3>
              <p className="muted small">Files are private to this event and expire after 90 days. Download links are short-lived.</p>
            </div>
            <button type="button" className="btn btn-ghost btn-small" disabled={historyLoading} onClick={() => setHistoryVersion((version) => version + 1)}>Refresh</button>
          </div>
          {historyLoading ? <p className="muted small">Loading export history…</p> :
            history.length === 0 ? <p className="muted small">No stored exports yet. Generate a PDF or CSV above.</p> : (
              <div className="guest-table-wrap">
                <table className="guest-table">
                  <thead><tr><th>File</th><th>Source</th><th>Status</th><th>Expires</th><th></th></tr></thead>
                  <tbody>
                    {history.map((item) => (
                      <tr key={item.id}>
                        <td>{item.fileName}</td>
                        <td className="muted">{item.sourceStamp}</td>
                        <td><span className={item.status === "ready" ? "badge badge-gold" : "badge"}>{item.status === "ready" ? "Ready" : "Upload pending"}</span></td>
                        <td className="muted">{new Date(item.expiresAt).toLocaleDateString()}</td>
                        <td>
                          <button type="button" className="link-button small" disabled={item.status !== "ready" || busyDownload !== null}
                            onClick={() => void downloadStored(item.id)}>
                            {busyDownload === item.id ? "Preparing…" : "Download"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </section>
      )}
    </div>
  );
}
