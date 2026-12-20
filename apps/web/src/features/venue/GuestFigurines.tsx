import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { toWorld, toWorldRotationY } from "../../domain/geometry";
import type { AgeGroup, Gender } from "../../domain/guest";
import type { PreviewSeating, SeatedGuest } from "../seating/previewSeating";
import { Label } from "./SceneLabel";

/*
 * Seated guest figurines. Each body part type is one InstancedMesh, so 400+
 * guests cost a handful of draw calls. Figures are built in a seat frame:
 * origin on the seat surface, +X facing the table (the chair's facing), +Y up.
 * Style follows the proposed `gender` field (female: sari silhouette and bun;
 * male: kurta and short hair; unspecified: neutral); size and posture follow
 * `ageGroup`. Only the guest's name is ever shown, never diet or accessibility.
 */

const SEAT_HEIGHT = 0.46;
const NEARBY_METRES = 5;
const MAX_NEARBY_LABELS = 24;

const AGE_SCALE: Record<AgeGroup, number> = { child: 0.74, adult: 1.12, elderly: 1.08 };
const AGE_LEAN: Record<AgeGroup, number> = { child: 0, adult: 0, elderly: -0.12 };

function piece(geometry: THREE.BufferGeometry, [x, y, z]: [number, number, number], rotation?: [number, number, number]) {
  if (rotation) geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rotation)));
  geometry.translate(x, y, z);
  return geometry;
}
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (top: number, bottom: number, h: number, seg = 18) => new THREE.CylinderGeometry(top, bottom, h, seg);
const ball = (r: number, phiLength = Math.PI * 2, thetaLength = Math.PI) => new THREE.SphereGeometry(r, 18, 12, 0, phiLength, 0, thetaLength);
const merge = (...parts: THREE.BufferGeometry[]) => mergeGeometries(parts.map((p) => p.toNonIndexed()), false)!;

const arms = () => [
  piece(box(0.08, 0.26, 0.08), [-0.01, 0.4, 0.17]),
  piece(box(0.08, 0.26, 0.08), [-0.01, 0.4, -0.17]),
  piece(box(0.28, 0.07, 0.075), [0.12, 0.28, 0.16]),
  piece(box(0.28, 0.07, 0.075), [0.12, 0.28, -0.16]),
];

const CLOTHING: Record<Gender, THREE.BufferGeometry> = {
  // Sari: fitted top flaring to the lap, draped fabric falling to the floor, pallu over one shoulder.
  female: merge(
    piece(cyl(0.12, 0.17, 0.46), [-0.02, 0.29, 0]),
    piece(box(0.4, 0.15, 0.36), [0.12, 0.075, 0]),
    piece(cyl(0.17, 0.2, 0.46, 16), [0.3, -0.23, 0]),
    piece(box(0.05, 0.5, 0.11), [-0.05, 0.36, 0.06], [0.45, 0, 0]),
    ...arms(),
  ),
  // Kurta: straight long top over trousers, separate legs.
  male: merge(
    piece(cyl(0.15, 0.16, 0.5), [-0.02, 0.3, 0]),
    piece(box(0.42, 0.15, 0.32), [0.12, 0.075, 0]),
    piece(box(0.12, 0.46, 0.12), [0.29, -0.23, 0.08]),
    piece(box(0.12, 0.46, 0.12), [0.29, -0.23, -0.08]),
    ...arms(),
  ),
  unspecified: merge(
    piece(cyl(0.13, 0.16, 0.48), [-0.02, 0.29, 0]),
    piece(box(0.4, 0.15, 0.32), [0.12, 0.075, 0]),
    piece(box(0.12, 0.46, 0.12), [0.29, -0.23, 0.08]),
    piece(box(0.12, 0.46, 0.12), [0.29, -0.23, -0.08]),
    ...arms(),
  ),
};

const SKIN_GEOMETRY = merge(
  piece(ball(0.105), [0, 0.66, 0]),
  piece(cyl(0.04, 0.045, 0.08, 10), [-0.01, 0.555, 0]),
  piece(ball(0.04), [0.27, 0.28, 0.16]),
  piece(ball(0.04), [0.27, 0.28, -0.16]),
);

const HAIR: Record<Gender, THREE.BufferGeometry> = {
  female: merge(piece(ball(0.112, Math.PI * 2, Math.PI * 0.55), [-0.005, 0.665, 0], [0, 0, 0.4]), piece(ball(0.058), [-0.12, 0.69, 0])),
  male: merge(piece(ball(0.11, Math.PI * 2, Math.PI * 0.42), [-0.005, 0.668, 0], [0, 0, 0.35])),
  unspecified: merge(piece(ball(0.111, Math.PI * 2, Math.PI * 0.48), [-0.005, 0.666, 0], [0, 0, 0.38])),
};

const MATERIAL = {
  clothing: new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 }),
  skin: new THREE.MeshStandardMaterial({ roughness: 0.7 }),
  hair: new THREE.MeshStandardMaterial({ roughness: 0.9 }),
};

const PALETTE: Record<Gender, string[]> = {
  female: ["#b0213a", "#c2185b", "#e07a1f", "#7b1fa2", "#1f6f8b", "#d4a017", "#2e7d32", "#ad1457", "#e85d75", "#00897b"],
  male: ["#f3ead8", "#d9c7a3", "#1f3a5f", "#6d4c41", "#8d1b1b", "#2f4f4f", "#c9a25e", "#4a5a7a", "#efe3c8", "#3e2723"],
  unspecified: ["#6b7f99", "#8c6d8f", "#5f7f6a", "#9a7b5b", "#7d8471"],
};
const SKIN = ["#8d5524", "#a0663a", "#c68642", "#b37b4b", "#e0ac69", "#9c6b45"];
const HAIR_COLOUR: Record<AgeGroup, string[]> = {
  child: ["#1b1410", "#2a1d16", "#3b2a1f"],
  adult: ["#1b1410", "#2a1d16", "#3b2a1f", "#120d0a"],
  elderly: ["#d8d3ca", "#b5b0a6", "#9e9a92"],
};

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
const pick = <T,>(list: T[], seed: number) => list[seed % list.length];

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const ONE = new THREE.Vector3(1, 1, 1);

function seatMatrix(entry: SeatedGuest) {
  const age = entry.guest.ageGroup;
  const s = AGE_SCALE[age];
  const table = new THREE.Matrix4().compose(
    new THREE.Vector3(...toWorld(entry.table.position)),
    new THREE.Quaternion().setFromAxisAngle(Y, toWorldRotationY(entry.table.rotationDegrees)),
    ONE,
  );
  const chair = new THREE.Matrix4().compose(
    new THREE.Vector3(...toWorld(entry.chair.position)),
    new THREE.Quaternion().setFromAxisAngle(Y, toWorldRotationY(entry.chair.rotationDegrees ?? 0)),
    ONE,
  );
  const body = new THREE.Matrix4().compose(new THREE.Vector3(0.03, SEAT_HEIGHT, 0), new THREE.Quaternion().setFromAxisAngle(Z, AGE_LEAN[age]), new THREE.Vector3(s, s, s));
  return table.multiply(chair).multiply(body);
}

interface Figure {
  entry: SeatedGuest;
  matrix: THREE.Matrix4;
  head: THREE.Vector3;
  gender: Gender;
  clothing: THREE.Color;
  skin: THREE.Color;
  hair: THREE.Color;
}

interface Batch {
  figures: Figure[];
  colour: (f: Figure) => THREE.Color;
}

const Instances = memo(function Instances({
  geometry,
  material,
  batch,
  onPick,
  onHover,
}: {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  batch: Batch;
  onPick: (figure: Figure) => void;
  onHover: (figure: Figure | null) => void;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const count = batch.figures.length;
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    batch.figures.forEach((figure, i) => {
      mesh.setMatrixAt(i, figure.matrix);
      mesh.setColorAt(i, batch.colour(figure));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
  }, [batch]);
  if (count === 0) return null;
  const figureAt = (e: ThreeEvent<PointerEvent | MouseEvent>) => (e.instanceId === undefined ? null : batch.figures[e.instanceId]);
  return (
    <instancedMesh
      key={count}
      ref={ref}
      args={[geometry, material, count]}
      castShadow
      onClick={(e) => {
        const f = figureAt(e);
        if (!f) return;
        e.stopPropagation();
        onPick(f);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        onHover(figureAt(e));
      }}
      onPointerOut={() => onHover(null)}
    />
  );
});

export function GuestFigurines({
  seating,
  selectedTableId,
  mode,
  onSelectTable,
}: {
  seating: PreviewSeating;
  selectedTableId: string | null;
  mode: "orbit" | "walk";
  onSelectTable: (tableId: string) => void;
}) {
  const figures = useMemo<Figure[]>(
    () =>
      seating.seated.map((entry) => {
        const seed = hash(entry.guest.id);
        const gender = entry.guest.gender ?? "unspecified";
        const matrix = seatMatrix(entry);
        return {
          entry,
          matrix,
          head: new THREE.Vector3(0, 0.98, 0).applyMatrix4(matrix),
          gender,
          clothing: new THREE.Color(pick(PALETTE[gender], seed)),
          skin: new THREE.Color(pick(SKIN, seed >>> 5)),
          hair: new THREE.Color(pick(HAIR_COLOUR[entry.guest.ageGroup], seed >>> 9)),
        };
      }),
    [seating],
  );

  const batches = useMemo(() => {
    const byGender = (g: Gender) => figures.filter((f) => f.gender === g);
    const genders: Gender[] = ["female", "male", "unspecified"];
    return {
      skin: { figures, colour: (f: Figure) => f.skin },
      clothing: genders.map((g) => ({ gender: g, batch: { figures: byGender(g), colour: (f: Figure) => f.clothing } })),
      hair: genders.map((g) => ({ gender: g, batch: { figures: byGender(g), colour: (f: Figure) => f.hair } })),
    };
  }, [figures]);

  const [hovered, setHovered] = useState<Figure | null>(null);
  const [nearby, setNearby] = useState<Figure[]>([]);
  const { camera } = useThree();
  const elapsed = useRef(0);
  const nearbyKey = useRef("");

  useFrame((_, delta) => {
    if (mode !== "walk") {
      if (nearbyKey.current) {
        nearbyKey.current = "";
        setNearby([]);
      }
      return;
    }
    elapsed.current += delta;
    if (elapsed.current < 0.25) return;
    elapsed.current = 0;
    const close = figures
      .map((f) => ({ f, d: f.head.distanceTo(camera.position) }))
      .filter((x) => x.d <= NEARBY_METRES)
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_NEARBY_LABELS)
      .map((x) => x.f);
    const key = close.map((f) => f.entry.guest.id).join(",");
    if (key !== nearbyKey.current) {
      nearbyKey.current = key;
      setNearby(close);
    }
  });

  const labelled = useMemo(() => {
    const map = new Map<string, Figure>();
    if (selectedTableId) for (const f of figures) if (f.entry.table.id === selectedTableId) map.set(f.entry.guest.id, f);
    for (const f of nearby) map.set(f.entry.guest.id, f);
    if (hovered) map.set(hovered.entry.guest.id, hovered);
    return [...map.values()];
  }, [figures, selectedTableId, nearby, hovered]);

  const pickFigure = (f: Figure) => onSelectTable(f.entry.table.id);
  return (
    <group>
      <Instances geometry={SKIN_GEOMETRY} material={MATERIAL.skin} batch={batches.skin} onPick={pickFigure} onHover={setHovered} />
      {batches.clothing.map(({ gender, batch }) => (
        <Instances key={`c-${gender}`} geometry={CLOTHING[gender]} material={MATERIAL.clothing} batch={batch} onPick={pickFigure} onHover={setHovered} />
      ))}
      {batches.hair.map(({ gender, batch }) => (
        <Instances key={`h-${gender}`} geometry={HAIR[gender]} material={MATERIAL.hair} batch={batch} onPick={pickFigure} onHover={setHovered} />
      ))}
      {labelled.map((f) => (
        <Label key={f.entry.guest.id} text={`${f.entry.guest.fullName}${f.entry.locked ? " · locked" : f.entry.manual ? " · moved" : ""}`} position={[f.head.x, f.head.y + 0.1, f.head.z]} size={0.028} tone="guest" fixedScreenSize />
      ))}
    </group>
  );
}
