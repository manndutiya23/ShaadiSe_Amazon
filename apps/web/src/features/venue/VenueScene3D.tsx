import { OrbitControls, PointerLockControls } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { memo, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import * as THREE from "three";
import { toWorld, toWorldRotationY } from "../../domain/geometry";
import type { Chair, SeatingTable, Venue, VenueObject } from "../../domain/venue";
import { usePreviewSeating, type PreviewSeating } from "../seating/previewSeating";
import { GuestFigurines } from "./GuestFigurines";
import { OBJECT_DEFAULTS } from "./objectStyles";
import { Label } from "./SceneLabel";
import { useVenueStore, type Selection } from "./venueStore";

type Kind = "table" | "object";
type OnSelect = (kind: Kind, id: string) => void;

const EYE_HEIGHT = 1.6;
const WALK_SPEED = 4; // metres per second
const TURN_SPEED = 1.8; // radians per second
const WALL_HEIGHT = 3.4;

/* Shared geometry/materials: hundreds of chairs reuse the same GPU resources. */
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cylinder: new THREE.CylinderGeometry(1, 1, 1, 40),
  sphere: new THREE.SphereGeometry(1, 20, 14),
};
const MAT = {
  cloth: new THREE.MeshStandardMaterial({ color: "#f3ece0", roughness: 0.85 }),
  clothSelected: new THREE.MeshStandardMaterial({ color: "#f6e3b8", roughness: 0.7, emissive: "#8a6420", emissiveIntensity: 0.45 }),
  clothLocked: new THREE.MeshStandardMaterial({ color: "#e6d6b4", roughness: 0.85 }),
  chairCover: new THREE.MeshStandardMaterial({ color: "#efe6d6", roughness: 0.9 }),
  chairSash: new THREE.MeshStandardMaterial({ color: "#c9a25e", roughness: 0.4, metalness: 0.5 }),
  gold: new THREE.MeshStandardMaterial({ color: "#c9a25e", roughness: 0.35, metalness: 0.7 }),
  flowers: new THREE.MeshStandardMaterial({ color: "#c9516e", roughness: 0.7 }),
  greenery: new THREE.MeshStandardMaterial({ color: "#4f6b3a", roughness: 0.9 }),
  wall: new THREE.MeshStandardMaterial({ color: "#e9dfcf", roughness: 0.95 }),
  ivory: new THREE.MeshStandardMaterial({ color: "#f1e8d8", roughness: 0.6 }),
};

function objectMaterial(object: VenueObject, selected: boolean) {
  const style = OBJECT_DEFAULTS[object.type];
  return (
    <meshStandardMaterial
      color={style.fill}
      roughness={object.type === "dance_floor" ? 0.15 : 0.7}
      metalness={object.type === "dance_floor" ? 0.2 : 0}
      transparent={object.type === "no_placement_zone"}
      opacity={object.type === "no_placement_zone" ? 0.55 : 1}
      emissive={selected ? "#8a6420" : "#000000"}
      emissiveIntensity={selected ? 0.5 : 0}
    />
  );
}

const VenueObjectMesh = memo(function VenueObjectMesh({ object, selected, onSelect }: { object: VenueObject; selected: boolean; onSelect: OnSelect }) {
  const { width: w, height: d } = object.dimensions;
  const select = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect("object", object.id);
  };
  let body: ReactNode;
  let labelHeight = 1.2;

  switch (object.type) {
    case "stage":
      labelHeight = 4.4;
      body = (
        <>
          <mesh geometry={GEO.box} scale={[w, 0.9, d]} position={[0, 0.45, 0]} castShadow receiveShadow>
            {objectMaterial(object, selected)}
          </mesh>
          <mesh geometry={GEO.box} material={MAT.gold} scale={[w, 3.4, 0.12]} position={[0, 2.6, -d / 2 + 0.06]} castShadow />
        </>
      );
      break;
    case "mandap": {
      labelHeight = 4.6;
      const posts: Array<[number, number]> = [
        [-w / 2 + 0.3, -d / 2 + 0.3],
        [w / 2 - 0.3, -d / 2 + 0.3],
        [-w / 2 + 0.3, d / 2 - 0.3],
        [w / 2 - 0.3, d / 2 - 0.3],
      ];
      body = (
        <>
          <mesh geometry={GEO.box} scale={[w, 0.3, d]} position={[0, 0.15, 0]} receiveShadow castShadow>
            {objectMaterial(object, selected)}
          </mesh>
          {posts.map(([px, pz]) => (
            <mesh key={`${px}:${pz}`} geometry={GEO.cylinder} material={MAT.gold} scale={[0.14, 3.4, 0.14]} position={[px, 1.95, pz]} castShadow />
          ))}
          <mesh geometry={GEO.box} scale={[w, 0.25, d]} position={[0, 3.75, 0]} castShadow>
            <meshStandardMaterial color="#9c2f3a" roughness={0.6} />
          </mesh>
          <mesh geometry={GEO.sphere} material={MAT.flowers} scale={[0.5, 0.35, 0.5]} position={[0, 4.0, 0]} />
        </>
      );
      break;
    }
    case "dance_floor":
      labelHeight = 0.8;
      body = (
        <mesh geometry={GEO.box} scale={[w, 0.06, d]} position={[0, 0.03, 0]} receiveShadow>
          {objectMaterial(object, selected)}
        </mesh>
      );
      break;
    case "entrance":
    case "exit": {
      labelHeight = 3.6;
      const span = Math.max(w, d);
      const alongX = w >= d;
      const post = (sign: number) => (alongX ? [sign * (span / 2), 1.4, 0] : [0, 1.4, sign * (span / 2)]) as [number, number, number];
      const color = object.type === "entrance" ? MAT.gold : MAT.greenery;
      body = (
        <>
          <mesh geometry={GEO.box} scale={[w, 0.02, d]} position={[0, 0.01, 0]} receiveShadow>
            {objectMaterial(object, selected)}
          </mesh>
          <mesh geometry={GEO.box} material={color} scale={[0.25, 2.8, 0.25]} position={post(-1)} castShadow />
          <mesh geometry={GEO.box} material={color} scale={[0.25, 2.8, 0.25]} position={post(1)} castShadow />
          <mesh geometry={GEO.box} material={color} scale={alongX ? [span + 0.25, 0.3, 0.3] : [0.3, 0.3, span + 0.25]} position={[0, 2.9, 0]} castShadow />
        </>
      );
      break;
    }
    case "walkway":
      labelHeight = 0.5;
      body = (
        <mesh geometry={GEO.box} scale={[w, 0.015, d]} position={[0, 0.008, 0]} receiveShadow>
          <meshStandardMaterial color="#7a1f2b" roughness={0.95} emissive={selected ? "#8a6420" : "#000000"} emissiveIntensity={selected ? 0.4 : 0} />
        </mesh>
      );
      break;
    case "pillar":
      labelHeight = WALL_HEIGHT + 0.4;
      body = (
        <mesh geometry={GEO.cylinder} material={selected ? MAT.clothSelected : MAT.ivory} scale={[w / 2, WALL_HEIGHT, d / 2]} position={[0, WALL_HEIGHT / 2, 0]} castShadow receiveShadow />
      );
      break;
    case "buffet": {
      labelHeight = 1.6;
      const alongX = w >= d;
      const count = Math.max(1, Math.floor(Math.max(w, d) / 1.4));
      body = (
        <>
          <mesh geometry={GEO.box} material={selected ? MAT.clothSelected : MAT.cloth} scale={[w, 0.9, d]} position={[0, 0.45, 0]} castShadow receiveShadow />
          {Array.from({ length: count }, (_, i) => {
            const along = -Math.max(w, d) / 2 + (Math.max(w, d) * (i + 0.5)) / count;
            return (
              <mesh key={i} geometry={GEO.cylinder} material={MAT.gold} scale={[0.25, 0.18, 0.25]} position={alongX ? [along, 0.99, 0] : [0, 0.99, along]} castShadow />
            );
          })}
        </>
      );
      break;
    }
    case "decoration":
      labelHeight = 2.2;
      body = (
        <>
          <mesh geometry={GEO.cylinder} material={MAT.gold} scale={[Math.min(w, d) * 0.18, 1.1, Math.min(w, d) * 0.18]} position={[0, 0.55, 0]} castShadow />
          <mesh geometry={GEO.sphere} material={MAT.flowers} scale={[w * 0.42, 0.45, d * 0.42]} position={[0, 1.3, 0]} castShadow />
        </>
      );
      break;
    default:
      // service_area, no_placement_zone: floor markings
      labelHeight = 0.8;
      body = (
        <mesh geometry={GEO.box} scale={[w, 0.03, d]} position={[0, 0.015, 0]} receiveShadow>
          {objectMaterial(object, selected)}
        </mesh>
      );
  }

  const showLabel = selected || ["stage", "mandap", "dance_floor", "entrance", "buffet"].includes(object.type);
  return (
    <group position={toWorld(object.position)} rotation={[0, toWorldRotationY(object.rotationDegrees), 0]} onClick={select}>
      {body}
      {showLabel && object.label && <Label text={object.label} height={labelHeight} />}
    </group>
  );
});

const ChairMesh = memo(function ChairMesh({ chair }: { chair: Chair }) {
  return (
    <group position={toWorld(chair.position)} rotation={[0, toWorldRotationY(chair.rotationDegrees ?? 0), 0]}>
      {/* Chair faces local +X (toward the table); the back sits at -X. */}
      <mesh geometry={GEO.box} material={MAT.chairCover} scale={[0.44, 0.46, 0.44]} position={[0, 0.23, 0]} castShadow />
      <mesh geometry={GEO.box} material={MAT.chairCover} scale={[0.07, 0.55, 0.44]} position={[-0.19, 0.73, 0]} castShadow />
      <mesh geometry={GEO.box} material={MAT.chairSash} scale={[0.075, 0.08, 0.45]} position={[-0.19, 0.62, 0]} />
    </group>
  );
});

const TableMesh = memo(function TableMesh({ table, selected, onSelect }: { table: SeatingTable; selected: boolean; onSelect: OnSelect }) {
  const { width: w, height: d } = table.dimensions;
  const round = table.shape === "round" || table.shape === "custom";
  const cloth = selected ? MAT.clothSelected : table.locked ? MAT.clothLocked : MAT.cloth;
  const centrepieces = round ? 1 : Math.max(1, Math.floor(Math.max(w, d) / 2.2));
  const alongX = w >= d;
  return (
    <group
      position={toWorld(table.position)}
      rotation={[0, toWorldRotationY(table.rotationDegrees), 0]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect("table", table.id);
      }}
    >
      {round ? (
        <mesh geometry={GEO.cylinder} material={cloth} scale={[w / 2, 0.76, d / 2]} position={[0, 0.38, 0]} castShadow receiveShadow />
      ) : (
        <mesh geometry={GEO.box} material={cloth} scale={[w, 0.76, d]} position={[0, 0.38, 0]} castShadow receiveShadow />
      )}
      {Array.from({ length: centrepieces }, (_, i) => {
        const along = centrepieces === 1 ? 0 : -Math.max(w, d) / 2 + (Math.max(w, d) * (i + 0.5)) / centrepieces;
        const [cx, cz] = alongX ? [along, 0] : [0, along];
        return (
          <group key={i} position={[cx, 0.76, cz]}>
            <mesh geometry={GEO.cylinder} material={MAT.gold} scale={[0.03, 0.4, 0.03]} position={[0, 0.2, 0]} />
            <mesh geometry={GEO.sphere} material={MAT.flowers} scale={[0.16, 0.13, 0.16]} position={[0, 0.45, 0]} castShadow />
          </group>
        );
      })}
      {table.chairs.map((chair) => (
        <ChairMesh key={chair.id} chair={chair} />
      ))}
      {selected && <Label text={`${table.locked ? "Locked · " : ""}${table.label} · ${table.capacity} seats`} height={1.8} size={0.7} />}
    </group>
  );
});

function Room({ venue }: { venue: Venue }) {
  const { width: W, height: H } = venue.dimensions;
  const indoor = venue.venueType === "indoor";
  const t = 0.25;
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[W / 2, -0.02, H / 2]} receiveShadow>
        <planeGeometry args={[W * 4, H * 4]} />
        <meshStandardMaterial color={indoor ? "#15110e" : "#2c3a22"} roughness={1} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[W / 2, 0, H / 2]} receiveShadow>
        <planeGeometry args={[W, H]} />
        <meshStandardMaterial color={indoor ? "#b8a487" : "#5d7a45"} roughness={indoor ? 0.45 : 0.95} />
      </mesh>
      {indoor && (
        <>
          <mesh geometry={GEO.box} material={MAT.wall} scale={[W + t * 2, WALL_HEIGHT, t]} position={[W / 2, WALL_HEIGHT / 2, -t / 2]} receiveShadow />
          <mesh geometry={GEO.box} material={MAT.wall} scale={[W + t * 2, WALL_HEIGHT, t]} position={[W / 2, WALL_HEIGHT / 2, H + t / 2]} receiveShadow />
          <mesh geometry={GEO.box} material={MAT.wall} scale={[t, WALL_HEIGHT, H]} position={[-t / 2, WALL_HEIGHT / 2, H / 2]} receiveShadow />
          <mesh geometry={GEO.box} material={MAT.wall} scale={[t, WALL_HEIGHT, H]} position={[W + t / 2, WALL_HEIGHT / 2, H / 2]} receiveShadow />
        </>
      )}
    </>
  );
}

function Lights({ venue }: { venue: Venue }) {
  const { width: W, height: H } = venue.dimensions;
  const target = useMemo(() => new THREE.Object3D(), []);
  const span = Math.max(W, H);
  const warmSpots = useMemo(() => {
    const spots: Array<[number, number]> = [];
    for (let x = W / 6; x < W; x += W / 3) for (let y = H / 6; y < H; y += H / 3) spots.push([x, y]);
    return spots;
  }, [W, H]);
  return (
    <>
      <hemisphereLight args={["#fff1dc", "#3a2a1e", 1.1]} />
      <primitive object={target} position={[W / 2, 0, H / 2]} />
      <directionalLight
        castShadow
        target={target}
        position={[W / 2 - span * 0.3, span * 0.9, H / 2 - span * 0.4]}
        intensity={1.8}
        color="#fff4e2"
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-left={-span * 0.75}
        shadow-camera-right={span * 0.75}
        shadow-camera-top={span * 0.75}
        shadow-camera-bottom={-span * 0.75}
        shadow-camera-far={span * 3}
        shadow-bias={-0.0004}
      />
      {warmSpots.map(([x, y]) => (
        <pointLight key={`${x}:${y}`} position={[x, 3.1, y]} intensity={9} distance={span / 2.2} decay={1} color="#ffcf8a" />
      ))}
    </>
  );
}

function overview(venue: Venue) {
  const { width: W, height: H } = venue.dimensions;
  const span = Math.max(W, H);
  return {
    position: new THREE.Vector3(W / 2, span * 0.62, H + span * 0.38),
    target: new THREE.Vector3(W / 2, 0, H / 2 - span * 0.05),
  };
}

function OrbitRig({ venue, resetToken }: { venue: Venue; resetToken: number }) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const { camera } = useThree();
  const venueKey = `${venue.id}:${venue.dimensions.width}x${venue.dimensions.height}`;
  useEffect(() => {
    const view = overview(venue);
    camera.position.copy(view.position);
    controls.current?.target.copy(view.target);
    controls.current?.update();
    // Reset only on explicit request or when a different venue loads, not on every edit.
  }, [resetToken, venueKey]);
  return <OrbitControls ref={controls} makeDefault maxPolarAngle={Math.PI / 2.08} minDistance={3} maxDistance={Math.max(venue.dimensions.width, venue.dimensions.height) * 2.2} />;
}

function WalkRig({ venue, resetToken }: { venue: Venue; resetToken: number }) {
  const { camera } = useThree();
  const keys = useRef(new Set<string>());
  const venueRef = useRef(venue);
  venueRef.current = venue;

  useEffect(() => {
    const v = venueRef.current;
    const { width: W, height: H } = v.dimensions;
    const centre = { x: W / 2, y: H / 2 };
    const entrance = v.objects.find((o) => o.type === "entrance");
    const focus = v.objects.find((o) => o.type === "stage") ?? v.objects.find((o) => o.type === "mandap");
    let start = { x: W / 2, y: H - 2 };
    if (entrance) {
      const dx = centre.x - entrance.position.x;
      const dy = centre.y - entrance.position.y;
      const len = Math.hypot(dx, dy) || 1;
      start = { x: entrance.position.x + (dx / len) * 2.5, y: entrance.position.y + (dy / len) * 2.5 };
    }
    camera.rotation.order = "YXZ";
    camera.position.set(...toWorld(start, EYE_HEIGHT));
    const look = focus?.position ?? centre;
    camera.lookAt(...toWorld(look, 1.4));
  }, [camera, resetToken]);

  useEffect(() => {
    const handled = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight"]);
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
    const down = (e: KeyboardEvent) => {
      if (!handled.has(e.code) || typing(e.target)) return;
      if (e.code.startsWith("Arrow")) e.preventDefault();
      keys.current.add(e.code);
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const clear = () => keys.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, []);

  useFrame((_, delta) => {
    const k = keys.current;
    if (k.size === 0) return;
    const dt = Math.min(delta, 0.1);
    if (k.has("ArrowLeft")) camera.rotation.y += TURN_SPEED * dt;
    if (k.has("ArrowRight")) camera.rotation.y -= TURN_SPEED * dt;
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const move = new THREE.Vector3();
    if (k.has("KeyW") || k.has("ArrowUp")) move.add(forward);
    if (k.has("KeyS") || k.has("ArrowDown")) move.sub(forward);
    if (k.has("KeyD")) move.add(right);
    if (k.has("KeyA")) move.sub(right);
    if (move.lengthSq() === 0) return;
    const fast = k.has("ShiftLeft") || k.has("ShiftRight") ? 2 : 1;
    move.normalize().multiplyScalar(WALK_SPEED * fast * dt);
    camera.position.add(move);
    const { width: W, height: H } = venueRef.current.dimensions;
    camera.position.x = Math.min(Math.max(camera.position.x, 0.3), W - 0.3);
    camera.position.z = Math.min(Math.max(camera.position.z, 0.3), H - 0.3);
    camera.position.y = EYE_HEIGHT;
  });

  return <PointerLockControls selector="#walk-look-button" />;
}

function SceneContents({
  venue,
  selection,
  onSelect,
  mode,
  resetToken,
  seating,
}: {
  venue: Venue;
  selection: Selection;
  onSelect: OnSelect;
  mode: "orbit" | "walk";
  resetToken: number;
  seating: PreviewSeating | null;
}) {
  return (
    <>
      <color attach="background" args={["#17130f"]} />
      <fog attach="fog" args={["#17130f", 70, 180]} />
      <Lights venue={venue} />
      <Room venue={venue} />
      {venue.objects.map((object) => (
        <VenueObjectMesh key={object.id} object={object} selected={selection?.id === object.id} onSelect={onSelect} />
      ))}
      {venue.tables.map((table) => (
        <TableMesh key={table.id} table={table} selected={selection?.id === table.id} onSelect={onSelect} />
      ))}
      {seating && (
        <GuestFigurines
          seating={seating}
          selectedTableId={selection?.kind === "table" ? selection.id : null}
          mode={mode}
          onSelectTable={(id) => onSelect("table", id)}
        />
      )}
      {mode === "orbit" ? <OrbitRig venue={venue} resetToken={resetToken} /> : <WalkRig venue={venue} resetToken={resetToken} />}
    </>
  );
}

export function VenueScene3D() {
  const { venue, selection, dispatch } = useVenueStore();
  const [mode, setMode] = useState<"orbit" | "walk">("orbit");
  const [resetToken, setResetToken] = useState(0);
  const [showGuests, setShowGuests] = useState(true);
  const seating = usePreviewSeating();
  const onSelect = useMemo<OnSelect>(() => (kind, id) => dispatch({ type: "select", selection: { kind, id } }), [dispatch]);
  if (!venue) return null;
  const activeGuests = seating ? seating.seated.length + seating.unseated.length : 0;

  return (
    <div className="scene3d">
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ fov: 50, near: 0.1, far: 600, position: overview(venue).position.toArray() }}
        onPointerMissed={() => mode === "orbit" && dispatch({ type: "select", selection: null })}
      >
        <SceneContents venue={venue} selection={selection} onSelect={onSelect} mode={mode} resetToken={resetToken} seating={showGuests ? seating : null} />
      </Canvas>

      {seating && (
        <div className="seating-badge" role="status">
          <span>
            <strong>{seating.source === "optimizer" ? "Optimizer seating proposal" : "Preview seating · not optimised"}</strong>
            <span className="tabular">
              {seating.seated.length} of {activeGuests} guests placed{seating.unseated.length > 0 ? ` · ${seating.unseated.length} without a seat` : ""}
            </span>
          </span>
          <button type="button" className="btn btn-ghost btn-small" aria-pressed={showGuests} onClick={() => setShowGuests((v) => !v)}>
            {showGuests ? "Hide guests" : "Show guests"}
          </button>
        </div>
      )}

      <div className="scene-controls" role="toolbar" aria-label="3D view controls">
        <div className="segmented segmented-small" role="group" aria-label="Camera mode">
          <button type="button" className={mode === "orbit" ? "active" : ""} aria-pressed={mode === "orbit"} onClick={() => setMode("orbit")}>
            Overview
          </button>
          <button type="button" className={mode === "walk" ? "active" : ""} aria-pressed={mode === "walk"} onClick={() => setMode("walk")}>
            Walk
          </button>
        </div>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => setResetToken((n) => n + 1)}>
          {mode === "walk" ? "Back to entrance" : "Reset view"}
        </button>
        {mode === "walk" && (
          <button type="button" id="walk-look-button" className="btn btn-ghost btn-small">
            Mouse look
          </button>
        )}
      </div>
      <p className="scene-hint">
        {mode === "orbit"
          ? `Same layout as the 2D plan · drag to orbit · scroll to zoom · right-drag to pan · click a table${seating ? " or guest" : ""} to select it${seating ? " and see names" : ""}`
          : `W A S D or ↑ ↓ to walk · ← → to turn · Shift to hurry · Mouse look locks the pointer (Esc releases)${seating ? " · names appear as you walk past" : ""}`}
      </p>
      <span className="view-badge">3D walkthrough</span>
    </div>
  );
}
