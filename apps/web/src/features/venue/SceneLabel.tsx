import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

function makeLabelTexture(text: string, tone: "default" | "guest") {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d")!;
  const font = "500 44px Inter, system-ui, sans-serif";
  context.font = font;
  const padX = 22;
  canvas.width = Math.ceil(context.measureText(text).width + padX * 2);
  canvas.height = 76;
  context.font = font; // resizing the canvas resets its state
  context.fillStyle = tone === "guest" ? "rgba(250, 245, 235, 0.92)" : "rgba(18, 16, 13, 0.85)";
  context.beginPath();
  context.roundRect(0, 0, canvas.width, canvas.height, 16);
  context.fill();
  context.fillStyle = tone === "guest" ? "#2a2118" : "#f3e6cc";
  context.textBaseline = "middle";
  context.fillText(text, padX, canvas.height / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Camera-facing text label drawn into a texture (no DOM overlay). */
export function Label({
  text,
  height = 0,
  size = 0.9,
  position,
  tone = "default",
  fixedScreenSize = false,
}: {
  text: string;
  height?: number;
  /** World units, or a fraction of the view height when fixedScreenSize. */
  size?: number;
  position?: [number, number, number];
  tone?: "default" | "guest";
  /** Same on-screen size at any distance (no perspective shrinking). */
  fixedScreenSize?: boolean;
}) {
  const texture = useMemo(() => makeLabelTexture(text, tone), [text, tone]);
  useEffect(() => () => texture.dispose(), [texture]);
  const aspect = (texture.image as HTMLCanvasElement).width / (texture.image as HTMLCanvasElement).height;
  const ref = useRef<THREE.Sprite>(null);
  const world = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }) => {
    const sprite = ref.current;
    if (!fixedScreenSize || !sprite) return;
    // World size grows with distance, so the label keeps the same on-screen size.
    const h = size * sprite.getWorldPosition(world).distanceTo(camera.position);
    sprite.scale.set(h * aspect, h, 1);
  });
  return (
    <sprite ref={ref} position={position ?? [0, height, 0]} scale={[size * aspect, size, 1]} renderOrder={10}>
      <spriteMaterial map={texture} transparent depthTest={false} />
    </sprite>
  );
}
