import type Konva from "konva";
import type { KonvaEventObject } from "konva/lib/Node";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Circle, Ellipse, Group, Layer, Line, Rect, Stage, Text, Transformer } from "react-konva";
import { roundTo, snap } from "../../domain/geometry";
import type { Point, SeatingTable, Venue, VenueObject } from "../../domain/venue";
import { OBJECT_DEFAULTS, TABLE_COLORS } from "./objectStyles";
import { useVenueStore } from "./venueStore";

type Kind = "table" | "object";
type View = { scale: number; x: number; y: number }; // pixels per metre + stage offset (renderer state only)

const MIN_SCALE = 3;
const MAX_SCALE = 160;
const ROTATION_SNAPS = [0, 45, 90, 135, 180, 225, 270, 315];

function useElementSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width: Math.floor(width), height: Math.floor(height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

function setCursor(event: KonvaEventObject<MouseEvent>, cursor: string) {
  const stage = event.target.getStage();
  if (stage) stage.container().style.cursor = cursor;
}

function fitView(venue: Venue, width: number, height: number): View {
  const pad = 40;
  const scale = Math.max(
    MIN_SCALE,
    Math.min((width - pad * 2) / venue.dimensions.width, (height - pad * 2) / venue.dimensions.height),
  );
  return {
    scale,
    x: (width - venue.dimensions.width * scale) / 2,
    y: (height - venue.dimensions.height * scale) / 2,
  };
}

interface NodeHandlers {
  /** False when the layout is frozen: nodes can be selected but not dragged or resized. */
  editable: boolean;
  onSelect: (kind: Kind, id: string) => void;
  onMove: (kind: Kind, id: string, position: Point, final: boolean) => void;
  onTransformed: (kind: Kind, id: string, node: Konva.Node) => void;
}

const VenueObjectNode = memo(function VenueObjectNode({
  object,
  selected,
  onSelect,
  editable,
  onMove,
  onTransformed,
}: { object: VenueObject; selected: boolean } & NodeHandlers) {
  const style = OBJECT_DEFAULTS[object.type];
  const { width: w, height: h } = object.dimensions;
  const showLabel = Math.max(w, h) >= 1.5 && object.label;
  const fontSize = Math.min(0.9, Math.max(0.28, Math.min(w, h) * 0.32));
  const round = object.type === "pillar" || object.type === "decoration";
  return (
    <Group
      id={object.id}
      x={object.position.x}
      y={object.position.y}
      rotation={object.rotationDegrees}
      draggable={editable}
      onMouseDown={(e) => {
        e.cancelBubble = true;
        onSelect("object", object.id);
      }}
      onTap={(e) => {
        e.cancelBubble = true;
        onSelect("object", object.id);
      }}
      onDragMove={(e) => onMove("object", object.id, e.target.position(), false)}
      onDragEnd={(e) => onMove("object", object.id, e.target.position(), true)}
      onTransformEnd={(e) => onTransformed("object", object.id, e.target)}
      onMouseEnter={(e) => setCursor(e, "move")}
      onMouseLeave={(e) => setCursor(e, "default")}
    >
      {round ? (
        <Ellipse
          radiusX={w / 2}
          radiusY={h / 2}
          fill={style.fill}
          stroke={selected ? TABLE_COLORS.selected : style.stroke}
          strokeWidth={selected ? 2.5 : 1.2}
          strokeScaleEnabled={false}
        />
      ) : (
        <Rect
          x={-w / 2}
          y={-h / 2}
          width={w}
          height={h}
          cornerRadius={Math.min(w, h) * 0.08}
          fill={style.fill}
          opacity={object.type === "walkway" || object.type === "no_placement_zone" ? 0.75 : 1}
          stroke={selected ? TABLE_COLORS.selected : style.stroke}
          strokeWidth={selected ? 2.5 : 1.2}
          dash={style.dashed ? [6, 4] : undefined}
          strokeScaleEnabled={false}
        />
      )}
      {showLabel && (
        <Text
          x={-w / 2}
          y={-h / 2}
          width={w}
          height={h}
          text={object.label}
          fontSize={fontSize}
          fontFamily="Inter, system-ui, sans-serif"
          fill="#f6f1e7"
          align="center"
          verticalAlign="middle"
          wrap="word"
          listening={false}
        />
      )}
    </Group>
  );
});

const TableNode = memo(function TableNode({
  table,
  selected,
  editable,
  onSelect,
  onMove,
  onTransformed,
}: { table: SeatingTable; selected: boolean } & NodeHandlers) {
  const { width: w, height: h } = table.dimensions;
  const round = table.shape === "round" || table.shape === "custom";
  const outline = selected ? TABLE_COLORS.selected : table.locked ? TABLE_COLORS.locked : TABLE_COLORS.clothStroke;
  return (
    <Group
      id={table.id}
      x={table.position.x}
      y={table.position.y}
      rotation={table.rotationDegrees}
      draggable={editable && !table.locked}
      onMouseDown={(e) => {
        e.cancelBubble = true;
        onSelect("table", table.id);
      }}
      onTap={(e) => {
        e.cancelBubble = true;
        onSelect("table", table.id);
      }}
      onDragMove={(e) => onMove("table", table.id, e.target.position(), false)}
      onDragEnd={(e) => onMove("table", table.id, e.target.position(), true)}
      onTransformEnd={(e) => onTransformed("table", table.id, e.target)}
      onMouseEnter={(e) => setCursor(e, table.locked ? "not-allowed" : "move")}
      onMouseLeave={(e) => setCursor(e, "default")}
    >
      {table.chairs.map((chair) => (
        <Circle
          key={chair.id}
          x={chair.position.x}
          y={chair.position.y}
          radius={0.22}
          fill={table.locked ? TABLE_COLORS.chairLocked : TABLE_COLORS.chair}
          stroke="#2a2420"
          strokeWidth={1}
          strokeScaleEnabled={false}
        />
      ))}
      {round ? (
        <Ellipse
          radiusX={w / 2}
          radiusY={h / 2}
          fill={TABLE_COLORS.cloth}
          stroke={outline}
          strokeWidth={selected ? 3 : 1.5}
          strokeScaleEnabled={false}
        />
      ) : (
        <Rect
          x={-w / 2}
          y={-h / 2}
          width={w}
          height={h}
          cornerRadius={0.12}
          fill={TABLE_COLORS.cloth}
          stroke={outline}
          strokeWidth={selected ? 3 : 1.5}
          strokeScaleEnabled={false}
        />
      )}
      <Text
        x={-w / 2}
        y={-h / 2}
        width={w}
        height={h}
        text={`${table.locked ? "🔒 " : ""}${table.label}\n${table.capacity} seats`}
        fontSize={Math.min(0.34, Math.max(0.2, Math.min(w, h) * 0.17))}
        lineHeight={1.25}
        fontFamily="Inter, system-ui, sans-serif"
        fill="#2b2118"
        align="center"
        verticalAlign="middle"
        listening={false}
      />
    </Group>
  );
});

export function VenueEditor2D() {
  const { venue, selection, dispatch, frozenReason } = useVenueStore();
  const editable = frozenReason === null;
  const containerRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(containerRef);
  const layerRef = useRef<Konva.Layer>(null);
  const transformerRef = useRef<Konva.Transformer>(null);
  const [view, setView] = useState<View | null>(null);

  // Latest venue for stable callbacks (keeps memoised nodes from re-rendering on every edit).
  const venueRef = useRef(venue);
  venueRef.current = venue;

  // Keep the plan fitted to the panel until the user zooms or pans; "Fit" turns this back on.
  const autoFit = useRef(true);
  const venueKey = venue ? `${venue.id}:${venue.dimensions.width}x${venue.dimensions.height}` : "";
  const hasSize = size.width > 0 && size.height > 0;
  useEffect(() => {
    autoFit.current = true;
  }, [venueKey]);
  useEffect(() => {
    const current = venueRef.current;
    if (current && hasSize && autoFit.current) setView(fitView(current, size.width, size.height));
  }, [venueKey, hasSize, size.width, size.height]);

  const onSelect = useCallback((kind: Kind, id: string) => dispatch({ type: "select", selection: { kind, id } }), [dispatch]);

  const onMove = useCallback(
    (kind: Kind, id: string, position: Point, final: boolean) =>
      dispatch({ type: "move", kind, id, position: final ? { x: snap(position.x), y: snap(position.y) } : position }),
    [dispatch],
  );

  const onTransformed = useCallback(
    (kind: Kind, id: string, node: Konva.Node) => {
      const current = venueRef.current;
      if (!current) return;
      const item = kind === "table" ? current.tables.find((t) => t.id === id) : current.objects.find((o) => o.id === id);
      if (!item) return;
      const scaleX = Math.abs(node.scaleX());
      const scaleY = Math.abs(node.scaleY());
      node.scaleX(1);
      node.scaleY(1);
      const dimensions = {
        width: roundTo(Math.max(0.2, item.dimensions.width * scaleX), 2),
        height: roundTo(Math.max(0.2, item.dimensions.height * scaleY), 2),
      };
      const patch = {
        position: { x: snap(node.x()), y: snap(node.y()) },
        rotationDegrees: roundTo(node.rotation(), 1),
        dimensions,
      };
      dispatch(kind === "table" ? { type: "updateTable", id, patch } : { type: "updateObject", id, patch });
    },
    [dispatch],
  );

  const selectedTable = selection?.kind === "table" ? venue?.tables.find((t) => t.id === selection.id) : undefined;
  const transformLocked = selectedTable?.locked ?? false;
  const keepRatio = selectedTable ? selectedTable.shape === "round" : false;

  useEffect(() => {
    const transformer = transformerRef.current;
    const layer = layerRef.current;
    if (!transformer || !layer) return;
    const node = selection && !transformLocked ? layer.findOne((n: Konva.Node) => n.id() === selection.id) : undefined;
    transformer.nodes(node ? [node] : []);
    transformer.getLayer()?.batchDraw();
  }, [selection, transformLocked, venue]);

  const zoomAt = (factor: number, pointer: Point) => {
    autoFit.current = false;
    setView((v) => {
      if (!v) return v;
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
      const world = { x: (pointer.x - v.x) / v.scale, y: (pointer.y - v.y) / v.scale };
      return { scale, x: pointer.x - world.x * scale, y: pointer.y - world.y * scale };
    });
  };

  const handleWheel = (e: KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const pointer = e.target.getStage()?.getPointerPosition();
    if (pointer) zoomAt(e.evt.deltaY > 0 ? 1 / 1.12 : 1.12, pointer);
  };

  const deselectOnEmpty = (e: KonvaEventObject<MouseEvent | TouchEvent>) => {
    if (e.target === e.target.getStage()) dispatch({ type: "select", selection: null });
  };

  const gridLines = (() => {
    if (!venue) return [];
    const lines: Array<{ points: number[]; major: boolean; key: string }> = [];
    const { width: W, height: H } = venue.dimensions;
    for (let x = 0; x <= W; x += 1) lines.push({ points: [x, 0, x, H], major: x % 5 === 0, key: `x${x}` });
    for (let y = 0; y <= H; y += 1) lines.push({ points: [0, y, W, y], major: y % 5 === 0, key: `y${y}` });
    return lines;
  })();

  return (
    <div className="editor2d" ref={containerRef}>
      {venue && view && hasSize && (
        <Stage
          width={size.width}
          height={size.height}
          scaleX={view.scale}
          scaleY={view.scale}
          x={view.x}
          y={view.y}
          draggable
          onWheel={handleWheel}
          onMouseDown={deselectOnEmpty}
          onTouchStart={deselectOnEmpty}
          onDragEnd={(e) => {
            const stage = e.target.getStage();
            if (stage && e.target === stage) {
              autoFit.current = false;
              setView((v) => (v ? { ...v, x: stage.x(), y: stage.y() } : v));
            }
          }}
        >
          <Layer listening={false}>
            <Rect
              x={0}
              y={0}
              width={venue.dimensions.width}
              height={venue.dimensions.height}
              fill={venue.venueType === "outdoor" ? "#1d2419" : "#1f1b17"}
            />
            {gridLines.map((line) => (
              <Line
                key={line.key}
                points={line.points}
                stroke={line.major ? "rgba(214,189,145,0.16)" : "rgba(255,255,255,0.045)"}
                strokeWidth={1}
                strokeScaleEnabled={false}
              />
            ))}
            {Array.from({ length: Math.floor(venue.dimensions.width / 5) + 1 }, (_, i) => (
              <Text key={`rx${i}`} x={i * 5 - 1} y={-0.9} width={2} align="center" text={`${i * 5} m`} fontSize={0.5} fill="#8a8579" />
            ))}
            {Array.from({ length: Math.floor(venue.dimensions.height / 5) + 1 }, (_, i) => (
              <Text key={`ry${i}`} x={-2.3} y={i * 5 - 0.25} width={2} align="right" text={`${i * 5}`} fontSize={0.5} fill="#8a8579" />
            ))}
            <Rect
              x={0}
              y={0}
              width={venue.dimensions.width}
              height={venue.dimensions.height}
              stroke="#d6bd91"
              strokeWidth={2}
              strokeScaleEnabled={false}
            />
          </Layer>
          <Layer ref={layerRef}>
            {venue.objects.map((object) => (
              <VenueObjectNode
                key={object.id}
                object={object}
                selected={selection?.id === object.id}
                editable={editable}
                onSelect={onSelect}
                onMove={onMove}
                onTransformed={onTransformed}
              />
            ))}
            {venue.tables.map((table) => (
              <TableNode
                key={table.id}
                table={table}
                selected={selection?.id === table.id}
                editable={editable}
                onSelect={onSelect}
                onMove={onMove}
                onTransformed={onTransformed}
              />
            ))}
            <Transformer
              ref={transformerRef}
              visible={editable}
              resizeEnabled={editable}
              rotateEnabled={editable}
              rotationSnaps={ROTATION_SNAPS}
              rotationSnapTolerance={6}
              keepRatio={keepRatio}
              enabledAnchors={
                keepRatio
                  ? ["top-left", "top-right", "bottom-left", "bottom-right"]
                  : ["top-left", "top-center", "top-right", "middle-left", "middle-right", "bottom-left", "bottom-center", "bottom-right"]
              }
              anchorStroke="#d6bd91"
              anchorFill="#1b1815"
              borderStroke="#e8c27a"
              borderDash={[4, 3]}
              anchorSize={9}
              boundBoxFunc={(oldBox, newBox) => (Math.abs(newBox.width) < 8 || Math.abs(newBox.height) < 8 ? oldBox : newBox)}
            />
          </Layer>
        </Stage>
      )}

      {view && (
        <div className="canvas-controls" role="toolbar" aria-label="2D view controls">
          <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.25, { x: size.width / 2, y: size.height / 2 })}>
            −
          </button>
          <span className="zoom-readout tabular">{Math.round(view.scale)} px/m</span>
          <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => zoomAt(1.25, { x: size.width / 2, y: size.height / 2 })}>
            +
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => {
              if (!venue) return;
              autoFit.current = true;
              setView(fitView(venue, size.width, size.height));
            }}
          >
            Fit
          </button>
        </div>
      )}
      <span className="view-badge">2D plan</span>
    </div>
  );
}
