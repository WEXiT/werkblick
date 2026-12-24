import * as THREE from 'three';
import type { Move, SceneNode, Vec3 } from './api';

export const NONE: Move = [0, 0, 0];
const turned = (m: Move) => m.length > 3;
const spin = (m: Move) => (turned(m) ? new THREE.Quaternion(m[3], m[4], m[5], m[6]) : new THREE.Quaternion());
const shift = (m: Move) => new THREE.Vector3(m[0], m[1], m[2]);
const make = (t: THREE.Vector3, q: THREE.Quaternion): Move => [t.x, t.y, t.z, q.x, q.y, q.z, q.w];

/** Without the noise of the calculation, so that right angles are exact */
function clean(m: THREE.Matrix4): THREE.Matrix4 {
  m.elements.forEach((v, i, e) => { if (i % 4 < 3 && i < 12) e[i] = Math.abs(v) < 1e-12 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-12 ? Math.sign(v) : v; });
  return m;
}
export const matrixOf = (m: Move) => clean(new THREE.Matrix4().makeRotationFromQuaternion(spin(m))).setPosition(m[0], m[1], m[2]);
/** Turned about a coordinate axis (0 to 2) through `center`; more than half a turn is possible. */
export function turnAbout(center: THREE.Vector3, axis: number, degrees: number): Move {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3().setComponent(axis, 1), THREE.MathUtils.degToRad(degrees));
  return make(center.clone().sub(center.clone().applyQuaternion(q)), q);
}
/** Degrees about the coordinate axis it was made with */
export function angleOf(m: Move): number {
  if (!turned(m)) return 0;
  const s = [m[3], m[4], m[5]].reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
  return THREE.MathUtils.radToDeg(2 * Math.atan2(s, m[6]));
}
/** First `a`, then `b` */
export function then(a: Move, b: Move): Move {
  if (!turned(a) && !turned(b)) return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  return make(shift(a).applyQuaternion(spin(b)).add(shift(b)), spin(b).multiply(spin(a)));
}
export function back(m: Move): Move {
  if (!turned(m)) return [-m[0], -m[1], -m[2]];
  const q = spin(m).normalize().invert();
  return make(shift(m).negate().applyQuaternion(q), q);
}
/** Rounded for keeping; three numbers if nothing is turned */
export function tidy(m: Move): Move {
  const at = m.slice(0, 3).map((v) => Number(v.toFixed(6)) + 0), q = spin(m).normalize();
  if (Math.hypot(q.x, q.y, q.z) < 1e-9) return at;
  return [...at, ...q.toArray().map((v) => (q.w < 0 ? -v : v) + 0)];
}
export const same = (a: Move, b: Move) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
export const isNone = (m: Move) => !turned(m) && !m.some(Boolean);

export const moved = (p: Vec3, m: Move) => new THREE.Vector3(...p).applyMatrix4(matrixOf(m)).toArray() as Vec3;
/** For directions */
export const swung = (d: Vec3, m: Move): Vec3 => (turned(m) ? new THREE.Vector3(...d).applyMatrix3(new THREE.Matrix3().setFromMatrix4(matrixOf(m))).toArray() as Vec3 : d);

/** Transforms of the nodes after some have been moved in the coordinates of the whole model. */
export function placed(nodes: SceneNode[], moves: Record<number, Move>): number[][] {
  const world: THREE.Matrix4[] = [];
  return nodes.map(({ transform: t, parent }, i) => {
    const local = new THREE.Matrix4().set(t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7], t[8], t[9], t[10], t[11], 0, 0, 0, 1);
    world.push(parent === null ? local : world[parent].clone().multiply(local));
    const own = moves[i] ?? NONE, above = (parent !== null && moves[parent]) || NONE;
    if (same(own, above)) return t;
    if (turned(own) || turned(above)) {
      const m = matrixOf(own).multiply(world[i]);
      const e = clean(parent === null ? m : matrixOf(above).multiply(world[parent]).invert().multiply(m)).elements;
      return t.map((_, k) => e[(k % 4) * 4 + Math.floor(k / 4)]);
    }
    const by = shift(own).sub(shift(above));
    if (parent !== null) by.applyMatrix3(new THREE.Matrix3().setFromMatrix4(world[parent]).invert());
    return t.map((v, k) => (k % 4 === 3 ? v + by.getComponent((k - 3) / 4) : v));
  });
}
