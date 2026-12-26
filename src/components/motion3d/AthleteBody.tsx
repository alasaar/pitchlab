"use client";

/**
 * PitchLab articulated athlete — a bespoke skinned 3D body driven by the
 * REAL captured world-landmark motion (no worker, no SIM capsules).
 *
 * Design: a stylized crash-test athlete in PitchLab colors. A 23-bone
 * skeleton is built once in a documented bind pose (A-pose, 1.75 m figure,
 * y-up, facing -z to match makeSceneMapper). Body parts (capsules, spheres,
 * boxes) are merged into ONE SkinnedMesh whose vertices are rigid-bound to
 * their bones; overlapping joint spheres keep deformation gap-free.
 *
 * Per frame, each bone is placed at its captured joint and aimed along the
 * captured bone direction (minimal rotation from the bind axis), so the mesh
 * replays the athlete's true 3D motion. Missing landmarks hold the last pose
 * — nothing is invented. This is a motion-driven rendering of real capture,
 * honestly distinct from a photo-real mesh recovery (SAM 3D / SMPL-X-class
 * workers upgrade the surface through the same slot).
 */

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { scenePoint, type Vec3 } from "@/lib/motion3d/metrics3d";
import { LM, type Frame } from "@/lib/types";
import { clamp } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* bind pose (meters, y-up, hips at ~0.98, facing -z)                  */
/* ------------------------------------------------------------------ */

interface BoneDef {
  name: string;
  parent: number; // index into BONES, -1 = root
  pos: [number, number, number]; // bind world position
  /** bind aim axis = normalized (aimRef - pos) */
  aimRef: [number, number, number];
}

const P = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
const lerp3 = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

// limb chain joints (A-pose arms, straight legs)
const SH_L = P(0.17, 1.4, 0);
const EL_L = P(0.44, 1.1, 0);
const WR_L = P(0.56, 0.9, 0);
const HD_L = P(0.62, 0.81, 0);
const HP_L = P(0.1, 0.94, 0);
const KN_L = P(0.1, 0.52, 0);
const AN_L = P(0.1, 0.1, 0);
const TOE_L = P(0.1, 0.06, -0.14);
const SH_R = P(-SH_L[0], SH_L[1], SH_L[2]);
const EL_R = P(-EL_L[0], EL_L[1], EL_L[2]);
const WR_R = P(-WR_L[0], WR_L[1], WR_L[2]);
const HD_R = P(-HD_L[0], HD_L[1], HD_L[2]);
const HP_R = P(-HP_L[0], HP_L[1], HP_L[2]);
const KN_R = P(-KN_L[0], KN_L[1], KN_L[2]);
const AN_R = P(-AN_L[0], AN_L[1], AN_L[2]);
const TOE_R = P(-TOE_L[0], TOE_L[1], TOE_L[2]);
const MID_HIP = P(0, 0.97, 0);
const MID_SH = P(0, 1.4, 0);
const HEAD_C = P(0, 1.63, 0);
const HEAD_T = P(0, 1.75, 0);

const BONES: BoneDef[] = [
  { name: "hips", parent: -1, pos: MID_HIP, aimRef: MID_SH },
  { name: "spine", parent: 0, pos: lerp3(MID_HIP, MID_SH, 0.33), aimRef: MID_SH },
  { name: "chest", parent: 1, pos: lerp3(MID_HIP, MID_SH, 0.66), aimRef: MID_SH },
  { name: "neck", parent: 2, pos: MID_SH, aimRef: HEAD_T },
  { name: "head", parent: 3, pos: HEAD_C, aimRef: HEAD_T },
  { name: "lShoulder", parent: 2, pos: SH_L, aimRef: EL_L },
  { name: "rShoulder", parent: 2, pos: SH_R, aimRef: EL_R },
  { name: "lUpperArm", parent: 5, pos: lerp3(SH_L, EL_L, 0.45), aimRef: EL_L },
  { name: "rUpperArm", parent: 6, pos: lerp3(SH_R, EL_R, 0.45), aimRef: EL_R },
  { name: "lLowerArm", parent: 7, pos: lerp3(EL_L, WR_L, 0.45), aimRef: WR_L },
  { name: "rLowerArm", parent: 8, pos: lerp3(EL_R, WR_R, 0.45), aimRef: WR_R },
  { name: "lHand", parent: 9, pos: lerp3(WR_L, HD_L, 0.5), aimRef: HD_L },
  { name: "rHand", parent: 10, pos: lerp3(WR_R, HD_R, 0.5), aimRef: HD_R },
  { name: "lUpperLeg", parent: 0, pos: lerp3(HP_L, KN_L, 0.5), aimRef: KN_L },
  { name: "rUpperLeg", parent: 0, pos: lerp3(HP_R, KN_R, 0.5), aimRef: KN_R },
  { name: "lLowerLeg", parent: 13, pos: lerp3(KN_L, AN_L, 0.45), aimRef: AN_L },
  { name: "rLowerLeg", parent: 14, pos: lerp3(KN_R, AN_R, 0.45), aimRef: AN_R },
  { name: "lFoot", parent: 15, pos: lerp3(AN_L, TOE_L, 0.35), aimRef: TOE_L },
  { name: "rFoot", parent: 16, pos: lerp3(AN_R, TOE_R, 0.35), aimRef: TOE_R },
  { name: "lToe", parent: 17, pos: lerp3(AN_L, TOE_L, 0.8), aimRef: TOE_L },
  { name: "rToe", parent: 18, pos: lerp3(AN_R, TOE_R, 0.8), aimRef: TOE_R },
];

const BONE_IDX: Record<string, number> = {};
BONES.forEach((b, i) => {
  BONE_IDX[b.name] = i;
});

/* ------------------------------------------------------------------ */
/* palette (vertex colors on a white material)                        */
/* ------------------------------------------------------------------ */

const C_BODY = new THREE.Color("#C7CBD4");
const C_JOINT = new THREE.Color("#9AA0AC");
const C_DARK = new THREE.Color("#17181D");
const C_ACCENT = new THREE.Color("#A3E635");

/* ------------------------------------------------------------------ */
/* geometry builder (single merged SkinnedMesh)                        */
/* ------------------------------------------------------------------ */

interface GeoAcc {
  pos: number[];
  norm: number[];
  col: number[];
  skin: number[]; // pairs boneIndex, weight flattened later
  idx: number[];
  count: number;
}

function pushGeo(acc: GeoAcc, geo: THREE.BufferGeometry, mat: THREE.Matrix4, bone: number, color: THREE.Color): void {
  const pos = geo.getAttribute("position");
  const norm = geo.getAttribute("normal");
  const normalMat = new THREE.Matrix3().getNormalMatrix(mat);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const base = acc.count;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mat);
    acc.pos.push(v.x, v.y, v.z);
    n.fromBufferAttribute(norm, i).applyMatrix3(normalMat).normalize();
    acc.norm.push(n.x, n.y, n.z);
    acc.col.push(color.r, color.g, color.b);
    acc.skin.push(bone, 1);
  }
  const index = geo.getIndex();
  if (index) {
    for (let i = 0; i < index.count; i++) acc.idx.push(base + index.getX(i));
  } else {
    for (let i = 0; i < pos.count; i++) acc.idx.push(base + i);
  }
  acc.count += pos.count;
  geo.dispose();
}

/** capsule between two points (cylinder + both end spheres) */
function addCapsule(
  acc: GeoAcc,
  a: [number, number, number],
  b: [number, number, number],
  ra: number,
  rb: number,
  bone: number,
  color: THREE.Color,
): void {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = Math.max(0.02, dir.length());
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  const mid = va.clone().add(vb).multiplyScalar(0.5);
  const mat = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
  const r = (ra + rb) / 2;
  const cyl = new THREE.CylinderGeometry(r, r, len, 10, 1, true);
  pushGeo(acc, cyl, mat, bone, color);
  const sphereA = new THREE.SphereGeometry(ra, 10, 10);
  pushGeo(acc, sphereA, new THREE.Matrix4().makeTranslation(va.x, va.y, va.z), bone, color);
  const sphereB = new THREE.SphereGeometry(rb, 10, 10);
  pushGeo(acc, sphereB, new THREE.Matrix4().makeTranslation(vb.x, vb.y, vb.z), bone, color);
}

function addSphere(acc: GeoAcc, p: [number, number, number], r: number, bone: number, color: THREE.Color): void {
  const geo = new THREE.SphereGeometry(r, 12, 12);
  pushGeo(acc, geo, new THREE.Matrix4().makeTranslation(p[0], p[1], p[2]), bone, color);
}

function addBox(
  acc: GeoAcc,
  p: [number, number, number],
  sx: number,
  sy: number,
  sz: number,
  bone: number,
  color: THREE.Color,
): void {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  pushGeo(acc, geo, new THREE.Matrix4().makeTranslation(p[0], p[1], p[2]), bone, color);
}

function buildAthlete(): { geometry: THREE.BufferGeometry; bones: THREE.Bone[] } {
  const acc: GeoAcc = { pos: [], norm: [], col: [], skin: [], idx: [], count: 0 };
  const b = (name: string) => BONE_IDX[name];

  // torso + pelvis
  addCapsule(acc, lerp3(MID_HIP, MID_SH, 0.05), lerp3(MID_HIP, MID_SH, 0.9), 0.155, 0.175, b("chest"), C_BODY);
  addSphere(acc, P(0, 0.99, 0), 0.145, b("hips"), C_BODY);
  addSphere(acc, lerp3(MID_HIP, MID_SH, 0.92), 0.15, b("chest"), C_JOINT);
  // neck + head + visor
  addCapsule(acc, MID_SH, P(HEAD_C[0], HEAD_C[1] - 0.04, HEAD_C[2]), 0.05, 0.045, b("neck"), C_BODY);
  addSphere(acc, HEAD_C, 0.105, b("head"), C_BODY);
  {
    // lime visor band on the head (brand accent)
    const geo = new THREE.CylinderGeometry(0.106, 0.106, 0.035, 16, 1, true);
    pushGeo(acc, geo, new THREE.Matrix4().makeTranslation(HEAD_C[0], HEAD_C[1] + 0.01, HEAD_C[2] - 0.01), b("head"), C_ACCENT);
  }
  // shoulders
  addSphere(acc, SH_L, 0.068, b("lShoulder"), C_JOINT);
  addSphere(acc, SH_R, 0.068, b("rShoulder"), C_JOINT);
  // arms (L/R mirrored)
  for (const [sh, el, wr, hd, ub, lb, hn] of [
    [SH_L, EL_L, WR_L, HD_L, b("lUpperArm"), b("lLowerArm"), b("lHand")],
    [SH_R, EL_R, WR_R, HD_R, b("rUpperArm"), b("rLowerArm"), b("rHand")],
  ] as [number[], number[], number[], number[], number, number, number][]) {
    addCapsule(acc, sh as [number, number, number], el as [number, number, number], 0.052, 0.044, ub, C_BODY);
    addSphere(acc, el as [number, number, number], 0.05, ub, C_JOINT);
    addCapsule(acc, el as [number, number, number], wr as [number, number, number], 0.042, 0.034, lb, C_BODY);
    addSphere(acc, wr as [number, number, number], 0.04, lb, C_JOINT);
    addCapsule(acc, wr as [number, number, number], hd as [number, number, number], 0.036, 0.028, hn, C_DARK);
  }
  // hips joints
  addSphere(acc, HP_L, 0.085, b("hips"), C_BODY);
  addSphere(acc, HP_R, 0.085, b("hips"), C_BODY);
  // legs
  for (const [hp, kn, an, toe, ub, lb, ft, to] of [
    [HP_L, KN_L, AN_L, TOE_L, b("lUpperLeg"), b("lLowerLeg"), b("lFoot"), b("lToe")],
    [HP_R, KN_R, AN_R, TOE_R, b("rUpperLeg"), b("rLowerLeg"), b("rFoot"), b("rToe")],
  ] as [number[], number[], number[], number[], number, number, number, number][]) {
    addCapsule(acc, hp as [number, number, number], kn as [number, number, number], 0.078, 0.056, ub, C_BODY);
    addSphere(acc, kn as [number, number, number], 0.058, ub, C_JOINT);
    addCapsule(acc, kn as [number, number, number], an as [number, number, number], 0.05, 0.036, lb, C_BODY);
    addSphere(acc, an as [number, number, number], 0.042, lb, C_JOINT);
    // boot: foot capsule + toe cap, amber sole stripe
    addCapsule(acc, an as [number, number, number], lerp3(an as [number, number, number], toe as [number, number, number], 0.7), 0.045, 0.032, ft, C_DARK);
    addSphere(acc, toe as [number, number, number], 0.034, to, C_DARK);
  }
  // chest plate accent (small lime plate on the sternum)
  addBox(acc, P(0, 1.33, -0.115), 0.1, 0.06, 0.02, b("chest"), C_ACCENT);

  // assemble geometry
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(acc.pos, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(acc.norm, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(acc.col, 3));
  const skinIdx = buildSkinAttributes(acc.skin);
  geometry.setAttribute("skinIndex", skinIdx.idx);
  geometry.setAttribute("skinWeight", skinIdx.weight);
  geometry.setIndex(acc.idx);

  // skeleton with bind local offsets
  const bones: THREE.Bone[] = BONES.map((def) => {
    const bone = new THREE.Bone();
    bone.name = def.name;
    return bone;
  });
  BONES.forEach((def, i) => {
    if (def.parent >= 0) {
      const parent = BONES[def.parent];
      bonePos(bones[i]).set(def.pos[0] - parent.pos[0], def.pos[1] - parent.pos[1], def.pos[2] - parent.pos[2]);
      bones[def.parent].add(bones[i]);
    } else {
      bonePos(bones[i]).set(def.pos[0], def.pos[1], def.pos[2]);
    }
  });
  return { geometry, bones };
}

function bonePos(bone: THREE.Bone): THREE.Vector3 {
  return bone.position;
}

/** skinIndex (pairs) + skinWeight attribute builder. */
function buildSkinAttributes(skin: number[]): { idx: THREE.Uint16BufferAttribute; weight: THREE.Float32BufferAttribute } {
  const n = skin.length / 2;
  const idxArr = new Uint16Array(n * 4);
  const wArr = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    idxArr[i * 4] = skin[i * 2];
    wArr[i * 4] = skin[i * 2 + 1];
  }
  return {
    idx: new THREE.Uint16BufferAttribute(idxArr, 4),
    weight: new THREE.Float32BufferAttribute(wArr, 4),
  };
}

/* ------------------------------------------------------------------ */
/* per-frame pose (world-landmark retarget)                            */
/* ------------------------------------------------------------------ */

interface PoseTarget {
  bone: string;
  /** scene-space position (the joint this bone sits at) */
  from: Vec3 | null;
  /** scene-space point the bone axis aims at */
  to: Vec3 | null;
}

function poseTargets(frame: Frame, map: (p: Vec3) => Vec3): PoseTarget[] {
  const mid = (a: number, c: number): Vec3 | null => {
    const pa = scenePoint(frame, a, map);
    const pc = scenePoint(frame, c, map);
    return pa && pc ? { x: (pa.x + pc.x) / 2, y: (pa.y + pc.y) / 2, z: (pa.z + pc.z) / 2 } : null;
  };
  const pt = (i: number): Vec3 | null => scenePoint(frame, i, map);
  const extend = (a: Vec3 | null, b: Vec3 | null, k: number): Vec3 | null =>
    a && b ? { x: b.x + (b.x - a.x) * k, y: b.y + (b.y - a.y) * k, z: b.z + (b.z - a.z) * k } : null;

  const midHip = mid(LM.lHip, LM.rHip);
  const midSh = mid(LM.lSh, LM.rSh);
  const earMid = mid(7, 8);
  const headTop = extend(midSh, earMid, 0.55);
  const spineUp = midHip && midSh ? { x: midSh.x, y: midSh.y + 0.02, z: midSh.z } : null;

  const arm = (side: "l" | "r") => {
    const sh = pt(side === "l" ? LM.lSh : LM.rSh);
    const el = pt(side === "l" ? 13 : 14);
    const wr = pt(side === "l" ? 15 : 16);
    const hd = extend(el, wr, 0.55);
    return { sh, el, wr, hd };
  };
  const leg = (side: "l" | "r") => {
    const hp = pt(side === "l" ? LM.lHip : LM.rHip);
    const kn = pt(side === "l" ? LM.lKnee : LM.rKnee);
    const an = pt(side === "l" ? LM.lAnk : LM.rAnk);
    const toe = pt(side === "l" ? LM.lToe : LM.rToe);
    return { hp, kn, an, toe };
  };

  const lerpV = (a: Vec3 | null, b: Vec3 | null, t: number): Vec3 | null =>
    a && b ? { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t } : null;

  const lArm = arm("l");
  const rArm = arm("r");
  const lLeg = leg("l");
  const rLeg = leg("r");

  return [
    { bone: "hips", from: midHip, to: spineUp },
    { bone: "spine", from: lerpV(midHip, midSh, 0.33), to: midSh },
    { bone: "chest", from: lerpV(midHip, midSh, 0.66), to: midSh },
    { bone: "neck", from: midSh, to: headTop },
    { bone: "head", from: earMid, to: headTop },
    { bone: "lShoulder", from: lArm.sh, to: lArm.el },
    { bone: "rShoulder", from: rArm.sh, to: rArm.el },
    { bone: "lUpperArm", from: lerpV(lArm.sh, lArm.el, 0.45), to: lArm.el },
    { bone: "rUpperArm", from: lerpV(rArm.sh, rArm.el, 0.45), to: rArm.el },
    { bone: "lLowerArm", from: lerpV(lArm.el, lArm.wr, 0.45), to: lArm.wr },
    { bone: "rLowerArm", from: lerpV(rArm.el, rArm.wr, 0.45), to: rArm.wr },
    { bone: "lHand", from: lerpV(lArm.wr, lArm.hd, 0.5), to: lArm.hd },
    { bone: "rHand", from: lerpV(rArm.wr, rArm.hd, 0.5), to: rArm.hd },
    { bone: "lUpperLeg", from: lerpV(lLeg.hp, lLeg.kn, 0.5), to: lLeg.kn },
    { bone: "rUpperLeg", from: lerpV(rLeg.hp, rLeg.kn, 0.5), to: rLeg.kn },
    { bone: "lLowerLeg", from: lerpV(lLeg.kn, lLeg.an, 0.45), to: lLeg.an },
    { bone: "rLowerLeg", from: lerpV(rLeg.kn, rLeg.an, 0.45), to: rLeg.an },
    { bone: "lFoot", from: lerpV(lLeg.an, lLeg.toe, 0.35), to: lLeg.toe },
    { bone: "rFoot", from: lerpV(rLeg.an, rLeg.toe, 0.35), to: rLeg.toe },
    { bone: "lToe", from: lerpV(lLeg.an, lLeg.toe, 0.8), to: lLeg.toe },
    { bone: "rToe", from: lerpV(rLeg.an, rLeg.toe, 0.8), to: rLeg.toe },
  ];
}

/* ------------------------------------------------------------------ */
/* the component                                                       */
/* ------------------------------------------------------------------ */

export function AthleteBody({ frame, map }: { frame: Frame; map: (p: Vec3) => Vec3 }) {
  const built = useMemo(() => buildAthlete(), []);
  // The skeleton's boneInverses MUST capture the A-pose: three r188 computes
  // them in the Skeleton constructor from the bones' CURRENT world matrices,
  // so the hierarchy is updated to the bind pose FIRST. (The old imperative
  // path got this right only as a side effect of SkinnedMesh.bind(), which
  // also made the whole mesh rely on a <primitive> that React 19 StrictMode
  // double-mounts could orphan — leaving a stale bind-pose body on screen
  // while the pose effect mutated an unmounted instance.)
  const skeleton = useMemo(() => {
    built.bones[0].updateMatrixWorld(true);
    return new THREE.Skeleton(built.bones);
  }, [built]);
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.08 }),
    [],
  );

  // the mesh lives at the origin (identity bind matrices are the SkinnedMesh
  // constructor defaults — exactly what this bind-pose-authored geometry
  // needs), so NO bind() call is required: skinning reduces to
  // boneMatrix * vertex with the A-pose inverses above.
  useEffect(
    () => () => {
      built.geometry.dispose();
      material.dispose();
    },
    [built, material],
  );

  // pose update: hierarchical world-space placement + minimal aim rotation.
  // Per-bone resilience: when a landmark pair drops out (ears occluded, a
  // heel out of frame) only THAT bone holds its last pose — the rest of the
  // body keeps replaying the real motion. (The whole-body freeze this
  // replaced turned one missing ear into a static mannequin.)
  useEffect(() => {
    const bones = built.bones;
    const worldPos = new Map<string, THREE.Vector3>();
    const worldQuat = new Map<string, THREE.Quaternion>();
    const targets = poseTargets(frame, map);
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const qAim = new THREE.Quaternion();
    const qInv = new THREE.Quaternion();
    const vTmp = new THREE.Vector3();
    let rootDone = false;

    for (const t of targets) {
      if (!t.from || !t.to) continue; // this bone holds its last local pose
      const bone = bones[BONE_IDX[t.bone]];
      const def = BONES[BONE_IDX[t.bone]];
      const bindPos = new THREE.Vector3(...def.pos);
      const bindAim = new THREE.Vector3(...def.aimRef).sub(bindPos).normalize();
      vA.set(t.from.x, t.from.y, t.from.z);
      vB.set(t.to.x, t.to.y, t.to.z);
      const dir = vB.clone().sub(vA);
      if (dir.lengthSq() < 1e-8) dir.copy(bindAim);
      dir.normalize();
      qAim.setFromUnitVectors(bindAim, dir);

      if (def.parent >= 0) {
        const parentName = BONES[def.parent].name;
        const pq = worldQuat.get(parentName);
        const pp = worldPos.get(parentName);
        if (!pq || !pp) continue; // parent held its pose — child holds too
        qInv.copy(pq).invert();
        bone.quaternion.copy(qInv).multiply(qAim);
        vTmp.copy(vA).sub(pp).applyQuaternion(qInv);
        bone.position.copy(vTmp);
      } else {
        bone.quaternion.copy(qAim);
        bone.position.copy(vA);
        // uniform scale: match the captured figure height to the 1.75 m bind
        const ankleL = scenePoint(frame, LM.lAnk, map);
        const ankleR = scenePoint(frame, LM.rAnk, map);
        let scale = 1;
        if (ankleL || ankleR) {
          const ankleY = Math.min(ankleL?.y ?? Infinity, ankleR?.y ?? Infinity);
          const chestY = targets[2]?.from?.y ?? worldPos.get("chest")?.y ?? BONES[2].pos[1];
          const poseSpan = Math.abs(chestY - ankleY) + 0.12; // shoulder->ankle + head allowance
          const bindSpan = Math.abs(BONES[2].pos[1] - AN_L[1]) + 0.12;
          scale = clamp(poseSpan / bindSpan, 0.82, 1.22);
        }
        bone.scale.setScalar(scale);
        rootDone = true;
      }
      worldPos.set(t.bone, vA.clone());
      worldQuat.set(t.bone, qAim.clone());
    }
    // nothing could be posed this frame (e.g. an empty landmark frame) — the
    // whole body simply keeps the previous pose; playback resumes on data.
    if (!rootDone) return;
  }, [frame, map, built]);

  // Declarative mesh: R3F builds and owns the SkinnedMesh instance per mount
  // (StrictMode-safe — no orphaned imperative object), while geometry, bones
  // and skeleton are the memoized shared data the pose effect mutates.
  // frustumCulled off: skinned bounds follow the BIND pose, not the motion.
  return (
    <skinnedMesh
      geometry={built.geometry}
      material={material}
      skeleton={skeleton}
      frustumCulled={false}
    >
      <primitive object={built.bones[0]} />
    </skinnedMesh>
  );
}
