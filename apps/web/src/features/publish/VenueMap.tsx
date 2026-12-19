import type { Point, Venue } from "../../domain/venue";
import { OBJECT_DEFAULTS } from "../venue/objectStyles";
import type { Route } from "./directions";

interface Props {
  venue: Venue;
  highlightTableId?: string;
  route?: Route | null;
  goal?: Point;
  /** Extra text under each table label, e.g. "8 / 10". */
  tableNotes?: Map<string, string>;
  /** "print" uses light colours for paper. */
  theme?: "screen" | "print";
  title: string;
}

/** Plain SVG plan of the canonical venue (metres, +Y down). Shared by guest directions and the PDF chart. */
export function VenueMap({ venue, highlightTableId, route, goal, tableNotes, theme = "screen", title }: Props) {
  const print = theme === "print";
  const { width, height } = venue.dimensions;
  const label = Math.max(0.55, Math.min(width, height) / 55);
  return (
    <svg viewBox={`-1 -1 ${width + 2} ${height + 2}`} role="img" aria-label={title} className="venue-map" preserveAspectRatio="xMidYMid meet">
      <title>{title}</title>
      <rect x={0} y={0} width={width} height={height} fill={print ? "#ffffff" : "#16150f"} stroke={print ? "#333" : "#5b5346"} strokeWidth={0.15} />
      {venue.objects.map((o) => {
        const style = OBJECT_DEFAULTS[o.type];
        return (
          <g key={o.id} transform={`translate(${o.position.x} ${o.position.y}) rotate(${o.rotationDegrees})`}>
            <rect
              x={-o.dimensions.width / 2}
              y={-o.dimensions.height / 2}
              width={o.dimensions.width}
              height={o.dimensions.height}
              fill={print ? "#eeeeee" : style.fill}
              stroke={print ? "#777" : style.stroke}
              strokeWidth={0.08}
              strokeDasharray={style.dashed ? "0.4 0.25" : undefined}
              opacity={o.type === "walkway" && !print ? 0.55 : 1}
            />
            {o.dimensions.width * o.dimensions.height > 6 && (
              <text y={0} fontSize={label} textAnchor="middle" dominantBaseline="middle" fill={print ? "#333" : "#e9dfcb"} transform={`rotate(${-o.rotationDegrees})`}>
                {o.label ?? style.label}
              </text>
            )}
          </g>
        );
      })}
      {venue.tables.map((t) => {
        const hot = t.id === highlightTableId;
        const fill = hot ? "#e8c27a" : print ? "#ffffff" : "#efe7d8";
        const stroke = hot ? "#7a5a1e" : print ? "#222" : "#bfae8e";
        const note = tableNotes?.get(t.id);
        return (
          <g key={t.id} transform={`translate(${t.position.x} ${t.position.y}) rotate(${t.rotationDegrees})`}>
            {t.shape === "round" ? (
              <circle r={Math.max(t.dimensions.width, t.dimensions.height) / 2} fill={fill} stroke={stroke} strokeWidth={hot ? 0.18 : 0.08} opacity={highlightTableId && !hot && !print ? 0.55 : 1} />
            ) : (
              <rect x={-t.dimensions.width / 2} y={-t.dimensions.height / 2} width={t.dimensions.width} height={t.dimensions.height} rx={0.15} fill={fill} stroke={stroke} strokeWidth={hot ? 0.18 : 0.08} opacity={highlightTableId && !hot && !print ? 0.55 : 1} />
            )}
            <g transform={`rotate(${-t.rotationDegrees})`}>
              <text y={note ? -label * 0.35 : 0} fontSize={label * 0.85} textAnchor="middle" dominantBaseline="middle" fill="#1d1a14" fontWeight={hot ? 700 : 500}>
                {t.label.replace(/^Table /, "")}
              </text>
              {note && <text y={label * 0.6} fontSize={label * 0.6} textAnchor="middle" dominantBaseline="middle" fill="#4b4536">{note}</text>}
            </g>
          </g>
        );
      })}
      {route && (
        <>
          <polyline points={route.points.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke={print ? "#b3261e" : "#ffd27a"} strokeWidth={0.32} strokeLinecap="round" strokeLinejoin="round" strokeDasharray="0.9 0.45" />
          <circle cx={route.start.x} cy={route.start.y} r={0.55} fill="#95bc91" stroke="#0d1a10" strokeWidth={0.1} />
        </>
      )}
      {goal && <circle cx={goal.x} cy={goal.y} r={0.45} fill="#ff7a59" stroke="#2a120c" strokeWidth={0.1} />}
    </svg>
  );
}
