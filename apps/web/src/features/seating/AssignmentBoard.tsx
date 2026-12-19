import { useMemo, useState, type DragEvent } from "react";
import type { Guest } from "../../domain/guest";
import type { SeatingTable } from "../../domain/venue";
import type { SeatingAssignment } from "./optimizerClient";
import { useSeatingOptimization, type EditOutcome } from "./seatingStore";

const DRAG_TYPE = "application/x-shaadise-guest";

interface Props {
  tables: SeatingTable[];
  guests: Guest[];
  assignments: SeatingAssignment[];
  changedByOptimizer: ReadonlySet<string>;
}

/**
 * Manual control over a proposal: move, swap, unseat, lock/unlock guests, families and tables.
 * Every action is also reachable without drag and drop (select a guest, then use the action bar).
 * Manual edits never lock anyone on their own.
 */
export function AssignmentBoard({ tables, guests, assignments, changedByOptimizer }: Props) {
  const { moveGuest, swapGuests, unassignGuest, setLocked, manualGuestIds } = useSeatingOptimization();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [swapMode, setSwapMode] = useState(false);
  const [moveTarget, setMoveTarget] = useState("");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [dropTableId, setDropTableId] = useState<string | null>(null);

  const guestsById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests]);
  const byGuest = useMemo(() => new Map(assignments.map((a) => [a.guestId, a])), [assignments]);
  const byTable = useMemo(() => {
    const map = new Map<string, SeatingAssignment[]>(tables.map((t) => [t.id, []]));
    for (const a of assignments) map.get(a.tableId)?.push(a);
    return map;
  }, [tables, assignments]);
  const unseated = guests.filter((g) => g.status === "active" && !byGuest.has(g.id));

  const q = query.trim().toLowerCase();
  const matches = (id: string) => !q || (guestsById.get(id)?.fullName.toLowerCase().includes(q) ?? false);
  const visibleTables = q ? tables.filter((t) => t.label.toLowerCase().includes(q) || (byTable.get(t.id) ?? []).some((a) => matches(a.guestId))) : tables;

  const selected = selectedId ? guestsById.get(selectedId) : undefined;
  const selectedAssignment = selectedId ? byGuest.get(selectedId) : undefined;
  const nameOf = (id: string) => guestsById.get(id)?.fullName ?? "Unknown guest";

  const report = (outcome: EditOutcome, success: string) => {
    setMessage(outcome ?? success);
    if (!outcome) { setSwapMode(false); setMoveTarget(""); }
    return !outcome;
  };

  const doMove = (guestId: string, tableId: string) => {
    const table = tables.find((t) => t.id === tableId);
    return report(moveGuest(guestId, tableId), `${nameOf(guestId)} moved to ${table?.label ?? "the table"}.`);
  };
  const doSwap = (a: string, b: string) => report(swapGuests(a, b), `${nameOf(a)} and ${nameOf(b)} swapped seats.`);

  const clickGuest = (id: string) => {
    if (swapMode && selectedId && selectedId !== id) {
      if (doSwap(selectedId, id)) setSelectedId(null);
      return;
    }
    setSwapMode(false);
    setSelectedId(selectedId === id ? null : id);
    setMessage(null);
  };

  // ---- Drag and drop ----
  const onDragStart = (e: DragEvent, guestId: string) => {
    e.dataTransfer.setData(DRAG_TYPE, guestId);
    e.dataTransfer.effectAllowed = "move";
  };
  const dragged = (e: DragEvent) => e.dataTransfer.getData(DRAG_TYPE);
  const allowDrop = (e: DragEvent, tableId?: string) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    if (tableId) setDropTableId(tableId);
  };

  const tableLocked = (tableId: string) => {
    const list = byTable.get(tableId) ?? [];
    return list.length > 0 && list.every((a) => a.locked);
  };
  const familyIds = selected ? guests.filter((g) => g.familyGroupId === selected.familyGroupId && byGuest.has(g.id)).map((g) => g.id) : [];
  const familyLocked = familyIds.length > 0 && familyIds.every((id) => byGuest.get(id)?.locked);

  return (
    <div className="board">
      <div className="board-toolbar">
        <input type="search" placeholder="Find a guest or table" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a guest or table" />
        <span className="muted small">Drag a guest onto a table to move them, or onto another guest to swap. Or click a guest for options.</span>
      </div>

      {selected && (
        <div className="board-actionbar" role="region" aria-label={`Actions for ${selected.fullName}`}>
          <strong>{selected.fullName}</strong>
          <span className="muted small">
            {selectedAssignment ? tables.find((t) => t.id === selectedAssignment.tableId)?.label : "No seat"}
            {selectedAssignment?.locked ? " · locked" : ""}
          </span>
          <div className="board-actions">
            <select value={moveTarget} onChange={(e) => setMoveTarget(e.target.value)} aria-label="Move to table">
              <option value="">Move to table…</option>
              {tables.map((t) => {
                const used = byTable.get(t.id)?.length ?? 0;
                return <option key={t.id} value={t.id} disabled={used >= t.capacity || t.id === selectedAssignment?.tableId}>{t.label} ({used}/{t.capacity})</option>;
              })}
            </select>
            <button type="button" className="btn btn-primary btn-small" disabled={!moveTarget} onClick={() => doMove(selected.id, moveTarget)}>Move</button>
            <button type="button" className={`btn btn-small ${swapMode ? "btn-warning" : "btn-ghost"}`} aria-pressed={swapMode} onClick={() => { setSwapMode(!swapMode); setMessage(swapMode ? null : `Click the guest to swap with ${selected.fullName}.`); }}>
              {swapMode ? "Cancel swap" : "Swap with…"}
            </button>
            {selectedAssignment && (
              <>
                <button type="button" className="btn btn-ghost btn-small" onClick={() => setLocked([selected.id], !selectedAssignment.locked)}>
                  {selectedAssignment.locked ? "Unlock guest" : "Lock guest"}
                </button>
                {familyIds.length > 1 && (
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => { setLocked(familyIds, !familyLocked); setMessage(`${familyLocked ? "Unlocked" : "Locked"} ${familyIds.length} seated members of this family.`); }}>
                    {familyLocked ? "Unlock family" : `Lock family (${familyIds.length})`}
                  </button>
                )}
                <button type="button" className="btn btn-ghost btn-small" onClick={() => { if (report(unassignGuest(selected.id), `${selected.fullName} no longer has a seat.`)) setSelectedId(null); }}>
                  Unseat
                </button>
              </>
            )}
            <button type="button" className="btn btn-ghost btn-small" onClick={() => { setSelectedId(null); setSwapMode(false); setMessage(null); }}>Done</button>
          </div>
        </div>
      )}
      {message && <p className="notice small" role="status">{message}</p>}

      <div className="assignment-grid">
        {visibleTables.map((table) => {
          const list = byTable.get(table.id) ?? [];
          const locked = tableLocked(table.id);
          return (
            <article
              key={table.id}
              className={`assignment-card ${dropTableId === table.id ? "drop-target" : ""} ${list.length >= table.capacity ? "is-full" : ""}`}
              onDragOver={(e) => allowDrop(e, table.id)}
              onDragLeave={() => setDropTableId((id) => (id === table.id ? null : id))}
              onDrop={(e) => { e.preventDefault(); setDropTableId(null); const id = dragged(e); if (id) doMove(id, table.id); }}
            >
              <div className="assignment-card-heading">
                <strong>{table.label}</strong>
                <span className="muted tabular">{list.length} / {table.capacity}</span>
                {list.length > 0 && (
                  <button type="button" className="link-button small" onClick={() => setLocked(list.map((a) => a.guestId), !locked)} aria-label={`${locked ? "Unlock" : "Lock"} everyone at ${table.label}`}>
                    {locked ? "Unlock table" : "Lock table"}
                  </button>
                )}
              </div>
              {list.length === 0 ? (
                <p className="muted small board-empty">Empty. Drop a guest here.</p>
              ) : (
                <ol>
                  {list.map((a) => (
                    <GuestRow
                      key={a.guestId}
                      name={nameOf(a.guestId)}
                      dimmed={Boolean(q) && !matches(a.guestId)}
                      locked={a.locked}
                      selected={selectedId === a.guestId}
                      swapCandidate={swapMode && selectedId !== a.guestId}
                      movedByHand={manualGuestIds.has(a.guestId)}
                      changed={changedByOptimizer.has(a.guestId)}
                      onClick={() => clickGuest(a.guestId)}
                      onDragStart={(e) => onDragStart(e, a.guestId)}
                      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setDropTableId(null); const id = dragged(e); if (id && id !== a.guestId) doSwap(id, a.guestId); }}
                      onDragOver={(e) => allowDrop(e)}
                    />
                  ))}
                </ol>
              )}
            </article>
          );
        })}
      </div>

      {unseated.length > 0 && (
        <section className="board-unseated" aria-label="Guests without a seat">
          <h4>Guests without a seat ({unseated.length})</h4>
          <p className="muted small">Drag onto a table, or click and use “Move to table”.</p>
          <ul>
            {unseated.map((g) => (
              <GuestRow
                key={g.id}
                name={g.fullName}
                hint={g.familyGroupId}
                dimmed={Boolean(q) && !matches(g.id)}
                locked={false}
                selected={selectedId === g.id}
                swapCandidate={false}
                movedByHand={manualGuestIds.has(g.id)}
                changed={false}
                onClick={() => clickGuest(g.id)}
                onDragStart={(e) => onDragStart(e, g.id)}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function GuestRow(props: {
  name: string;
  hint?: string;
  dimmed: boolean;
  locked: boolean;
  selected: boolean;
  swapCandidate: boolean;
  movedByHand: boolean;
  changed: boolean;
  onClick: () => void;
  onDragStart: (e: DragEvent) => void;
  onDrop?: (e: DragEvent) => void;
  onDragOver?: (e: DragEvent) => void;
}) {
  return (
    <li
      className={`guest-chip ${props.selected ? "selected" : ""} ${props.dimmed ? "dimmed" : ""} ${props.swapCandidate ? "swap-candidate" : ""}`}
      draggable={!props.locked}
      onDragStart={props.onDragStart}
      onDrop={props.onDrop}
      onDragOver={props.onDragOver}
    >
      <button type="button" className="link-button" onClick={props.onClick} aria-pressed={props.selected}>
        {props.name}
      </button>
      {props.hint && <span className="muted small"> · {props.hint}</span>}
      {props.locked && <span className="badge badge-gold" title="Kept in place when you re-optimise">Locked</span>}
      {props.movedByHand && <span className="badge badge-manual" title="Moved by hand since the last optimizer run">Moved</span>}
      {!props.movedByHand && props.changed && <span className="badge" title="The optimizer changed this guest's table in the last run">Changed</span>}
    </li>
  );
}
