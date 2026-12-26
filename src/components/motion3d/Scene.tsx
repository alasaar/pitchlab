"use client";

import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Grid, Line, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  CONNECTIONS_3D,
  kickIndices3d,
  makeSceneMapper,
  scenePoint,
  storedSeriesFps,
  type Vec3,
} from "@/lib/motion3d/metrics3d";
import { arcAtTime, type BallArc3D } from "@/lib/motion3d/balltrack3d";
import { AthleteBody } from "@/components/motion3d/AthleteBody";
import { LM, type Frame, type MeshData, type Side } from "@/lib/types";
import { clamp } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* building blocks                                                     */
/* ------------------------------------------------------------------ */

const LIME = "#A3E635";
const AMBER = "#FBBF24";
const SKY = "#38BDF8";

function Limb({
  a,
  b,
  radius,
  color,
  opacity = 1,
}: {
  a: Vec3;
  b: Vec3;
  radius: number;
  color: string;
  opacity?: number;
}) {
  const { mid, quat, len } = useMemo(() => {
    const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    const len = Math.max(0.004, dir.length());
    const mid = new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.normalize(),
    );
    return { mid, quat, len };
  }, [a.x, a.y, a.z, b.x, b.y, b.z]);

  return (
    <mesh position={mid} quaternion={quat}>
      <cylinderGeometry args={[radius, radius, len, 10]} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={0.5}
        roughness={0.45}
        transparent={opacity < 1}
        opacity={opacity}
      />
    </mesh>
  );
}

function Joint({ p, radius, color, opacity = 1 }: { p: Vec3; radius: number; color: string; opacity?: number }) {
  return (
    <mesh position={[p.x, p.y, p.z]}>
      <sphereGeometry args={[radius, 14, 14]} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={0.4}
        roughness={0.35}
        transparent={opacity < 1}
        opacity={opacity}
      />
    </mesh>
  );
}

/** The world-landmark skeleton: lime limbs, amber joints, head sphere. */
function Skeleton3D({
  frame,
  map,
  thickness = 1,
  color = LIME,
  opacity = 1,
}: {
  frame: Frame;
  map: (p: Vec3) => Vec3;
  /** SIM capsule body renders thicker limbs */
  thickness?: number;
  color?: string;
  opacity?: number;
}) {
  const joints: Vec3[] = [];
  for (let i = 11; i < 33; i++) {
    const p = scenePoint(frame, i, map);
    if (p) joints.push(p);
  }
  const head = useMemo(() => {
    const l = scenePoint(frame, 7, map);
    const r = scenePoint(frame, 8, map);
    const nose = scenePoint(frame, LM.nose, map);
    if (l && r) return { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2, z: (l.z + r.z) / 2 };
    return nose;
  }, [frame, map]);

  return (
    <group>
      {CONNECTIONS_3D.map(([a, b], i) => {
        const pa = scenePoint(frame, a, map);
        const pb = scenePoint(frame, b, map);
        if (!pa || !pb) return null;
        return (
          <Limb
            key={i}
            a={pa}
            b={pb}
            radius={0.032 * thickness}
            color={color}
            opacity={opacity}
          />
        );
      })}
      {joints.map((p, i) => (
        <Joint key={i} p={p} radius={0.045 * thickness} color={AMBER} opacity={opacity} />
      ))}
      {head && <Joint p={head} radius={0.095 * thickness} color={color} opacity={opacity} />}
    </group>
  );
}

/** Fading sky trail of the kick foot across recent frames. */
function KickTrail({
  frames,
  map,
  frameIdx,
  kicker,
  span = 8,
}: {
  frames: Frame[];
  map: (p: Vec3) => Vec3;
  frameIdx: number;
  kicker: Side;
  span?: number;
}) {
  const idx = kickIndices3d(kicker);
  const segments = useMemo(() => {
    const out: { pts: [number, number, number][]; alpha: number }[] = [];
    for (let j = Math.max(1, frameIdx - span); j <= frameIdx; j++) {
      const pa = scenePoint(frames[j - 1], idx.ank, map);
      const pb = scenePoint(frames[j], idx.ank, map);
      if (!pa || !pb) continue;
      out.push({
        pts: [
          [pa.x, pa.y, pa.z],
          [pb.x, pb.y, pb.z],
        ],
        alpha: 0.14 + (0.72 * (j - (frameIdx - span))) / span,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames, frameIdx, map, kicker, span]);

  return (
    <group>
      {segments.map((s, i) => (
        <Line
          key={i}
          points={s.pts}
          color={SKY}
          lineWidth={2.4}
          transparent
          opacity={s.alpha}
        />
      ))}
    </group>
  );
}

/** Lime ring flashing at the kick foot on the contact frame. */
function ContactFlash({
  frame,
  map,
  kicker,
  active,
}: {
  frame: Frame;
  map: (p: Vec3) => Vec3;
  kicker: Side;
  active: boolean;
}) {
  const ref = useRef<THREE.Mesh>(null);
  const idx = kickIndices3d(kicker);
  const toe = scenePoint(frame, idx.toe, map) ?? scenePoint(frame, idx.ank, map);
  useFrame((state) => {
    if (!ref.current || !active) return;
    const t = state.clock.elapsedTime;
    const s = 1 + 0.45 * (1 + Math.sin(t * 14)) / 2;
    ref.current.scale.setScalar(s);
  });
  if (!toe) return null;
  return (
    <group position={[toe.x, toe.y, toe.z]}>
      {/* persistent strike-point marker */}
      <mesh>
        <sphereGeometry args={[0.035, 12, 12]} />
        <meshStandardMaterial color={LIME} emissive={LIME} emissiveIntensity={0.9} />
      </mesh>
      {active && (
        <mesh ref={ref} rotation={[-Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.16, 0.02, 10, 40]} />
          <meshStandardMaterial
            color={LIME}
            emissive={LIME}
            emissiveIntensity={1.4}
            transparent
            opacity={0.95}
          />
        </mesh>
      )}
    </group>
  );
}

/** Real body mesh from analysis.vision.mesh (SAM 3D / SMPL-X workers). */
function MeshBody({ mesh, map }: { mesh: MeshData; map: (p: Vec3) => Vec3 }) {
  const geometry = useMemo(() => {
    // apply the same axis mapping as the skeleton, then normalize the figure
    // to stand on y=0 at roughly human scale (worker frames vary).
    const mapped = mesh.vertices.map((v) => map({ x: v[0], y: v[1], z: v[2] }));
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of mapped) {
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    const h = Math.max(0.05, maxY - minY);
    const scale = clamp(1.75 / h, 0.2, 5);
    const lift = -minY * scale;
    const positions = new Float32Array(mapped.length * 3);
    mapped.forEach((p, i) => {
      positions[i * 3] = p.x * scale;
      positions[i * 3 + 1] = p.y * scale + lift;
      positions[i * 3 + 2] = p.z * scale;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const index: number[] = [];
    for (const f of mesh.faces) index.push(f[0], f[1], f[2]);
    geo.setIndex(index);
    geo.computeVertexNormals();
    return geo;
  }, [mesh, map]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial
        color="#1F3A1F"
        emissive={LIME}
        emissiveIntensity={0.08}
        roughness={0.55}
        metalness={0.1}
        flatShading
        transparent
        opacity={0.92}
      />
    </mesh>
  );
}

/** Measured ball flight: full faint arc + bright traveled portion + moving ball. */
function BallFlight3D({ arc, tNow }: { arc: BallArc3D; tNow: number }) {
  const full = useMemo(() => arc.points.map((p) => new THREE.Vector3(...p)), [arc]);
  const traveled = useMemo(() => {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < arc.ts.length; i++) {
      if (arc.ts[i] <= tNow) out.push(new THREE.Vector3(...arc.points[i]));
    }
    return out;
  }, [arc, tNow]);
  const ballPos = arcAtTime(arc, tNow);
  return (
    <group>
      {full.length >= 2 && (
        <Line points={full} color="#22D3EE" lineWidth={1.6} transparent opacity={0.2} />
      )}
      {traveled.length >= 2 && (
        <Line points={traveled} color="#22D3EE" lineWidth={2.6} transparent opacity={0.85} />
      )}
      {arc.landing && (
        <mesh position={arc.landing} rotation={[-Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.14, 0.014, 8, 36]} />
          <meshStandardMaterial color="#22D3EE" emissive="#22D3EE" emissiveIntensity={0.8} transparent opacity={0.7} />
        </mesh>
      )}
      {ballPos && (
        <mesh position={ballPos}>
          <sphereGeometry args={[0.055, 14, 14]} />
          <meshStandardMaterial color="#22D3EE" emissive="#22D3EE" emissiveIntensity={0.85} roughness={0.3} />
        </mesh>
      )}
    </group>
  );
}

/** Camera preset rig: Side / Front lock the camera, Free hands it to OrbitControls. */
function CameraRig({
  preset,
  target,
}: {
  preset: "side" | "front" | "free";
  target: [number, number, number];
}) {
  const { camera } = useThree();
  const controlsRef = useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const lookTarget = useMemo(() => new THREE.Vector3(...target), [target]);
  const desired = useMemo(() => {
    if (preset === "side") return new THREE.Vector3(3.4, 1.15, 0.6);
    if (preset === "front") return new THREE.Vector3(0.2, 1.2, 3.9);
    return null;
  }, [preset]);

  useFrame(() => {
    if (!desired) return;
    camera.position.lerp(desired, 0.12);
    camera.lookAt(lookTarget);
    const controls = controlsRef.current;
    if (controls) {
      controls.target.lerp(lookTarget, 0.12);
      controls.update();
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={preset === "free"}
      enableDamping
      dampingFactor={0.08}
      target={target}
      minDistance={1.2}
      maxDistance={10}
      maxPolarAngle={Math.PI / 2.05}
    />
  );
}

/** Expose the WebGL renderer to the parent (Download PNG uses toDataURL). */
function GlRegister({ onReady }: { onReady: (gl: THREE.WebGLRenderer) => void }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    onReady(gl);
  }, [gl, onReady]);
  return null;
}

/* ------------------------------------------------------------------ */
/* the scene                                                           */
/* ------------------------------------------------------------------ */

export type CameraPreset = "side" | "front" | "free";
export type BodyMeshMode = "off" | "athlete" | "mesh";

export interface SceneProps {
  frames: Frame[];
  kicker: Side;
  frameIdx: number;
  contactIdx: number;
  ghost: boolean;
  bodyMesh: BodyMeshMode;
  meshData: MeshData | null;
  cameraPreset: CameraPreset;
  /** measured ball flight (side-plane projection of the real track) */
  ballArc: BallArc3D | null;
  ballFlight: boolean;
  onGlReady: (gl: THREE.WebGLRenderer) => void;
}

export function MotionScene({
  frames,
  kicker,
  frameIdx,
  contactIdx,
  ghost,
  bodyMesh,
  meshData,
  cameraPreset,
  ballArc,
  ballFlight,
  onGlReady,
}: SceneProps) {
  const map = useMemo(() => makeSceneMapper(frames), [frames]);
  const clampedIdx = clamp(frameIdx, 0, frames.length - 1);
  const frame = frames[clampedIdx];
  const fps = storedSeriesFps(frames);

  // ghost poses: contact-0.3 s, contact, contact+0.3 s
  const ghostIdx = useMemo(() => {
    const d = Math.max(1, Math.round(0.3 * fps));
    return [
      clamp(contactIdx - d, 0, frames.length - 1),
      contactIdx,
      clamp(contactIdx + d, 0, frames.length - 1),
    ];
  }, [contactIdx, fps, frames.length]);

  if (!frame) return null;

  return (
    <Canvas
      gl={{ preserveDrawingBuffer: true, antialias: true }}
      dpr={[1, 2]}
      camera={{ position: [3.4, 1.15, 0.6], fov: 42 }}
    >
      <color attach="background" args={["#05060A"]} />
      <fog attach="fog" args={["#05060A", 6, 17]} />
      <ambientLight intensity={0.35} />
      <directionalLight position={[3, 5, 2]} intensity={0.75} />
      <directionalLight position={[-3, 3, -2]} intensity={0.3} color="#38BDF8" />
      <pointLight position={[0, 1.6, 1.4]} intensity={14} color={LIME} distance={9} decay={2} />

      <Grid
        position={[0, 0, 0]}
        args={[24, 24]}
        cellSize={0.5}
        cellThickness={0.6}
        cellColor="#1E2A16"
        sectionSize={2}
        sectionThickness={1}
        sectionColor="#2E4416"
        fadeDistance={19}
        fadeStrength={1.2}
        infiniteGrid
      />

      {ghost && (
        <group>
          {ghostIdx.map((gi, i) => (
            <Skeleton3D
              key={i}
              frame={frames[clamp(gi, 0, frames.length - 1)]}
              map={map}
              color={SKY}
              thickness={0.85}
              opacity={i === 1 ? 0.32 : 0.2}
            />
          ))}
        </group>
      )}

      {bodyMesh === "mesh" && meshData && <MeshBody mesh={meshData} map={map} />}

      {/* REAL articulated athlete from world landmarks (default body), or the
          landmark skeleton when the body is toggled off / under a worker mesh */}
      {bodyMesh === "athlete" ? (
        <AthleteBody frame={frame} map={map} />
      ) : (
        <Skeleton3D frame={frame} map={map} />
      )}

      {ballFlight && ballArc && <BallFlight3D arc={ballArc} tNow={frame.t} />}

      <KickTrail frames={frames} map={map} frameIdx={clampedIdx} kicker={kicker} />
      <ContactFlash
        frame={frame}
        map={map}
        kicker={kicker}
        active={clampedIdx === contactIdx}
      />

      <CameraRig preset={cameraPreset} target={[0, 1, 0]} />
      <GlRegister onReady={onGlReady} />
    </Canvas>
  );
}
