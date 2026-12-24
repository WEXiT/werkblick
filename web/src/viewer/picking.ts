import * as THREE from 'three';
import type { Pick } from '../api';
import type { Text } from '../i18n';
import type { Leaf } from './model';

/** What may be picked. `auto` prefers corners, then edges, then faces. */
export type PickFilter = 'auto' | 'face' | 'edge' | 'point';

export interface Hit { leaf: Leaf; pick: Pick; label: Text }

/** `only`: the parts themselves are not shown, just the section. */
export interface Clip { normal: THREE.Vector3; offset: number; only: boolean }

/** Section caps offer surface points and contour corners for measuring. */
export interface CapHit { point: THREE.Vector3; leaf: Leaf; corner: THREE.Vector3 | null }

interface Surface { leaf: Leaf; distance: number; point: THREE.Vector3; triangle: number }

const SNAP = 9; // pixels

export class Picker {
  /** The points along the curves of meshes can be caught as well. */
  points = false;

  constructor(
    private readonly camera: () => THREE.Camera,
    private readonly size: () => { width: number; height: number },
    private readonly leaves: () => Leaf[],
    private readonly clip: () => Clip | null,
    private readonly cap: (ray: THREE.Ray, tolerance: number) => CapHit | null,
  ) {}

  ray(x: number, y: number): THREE.Ray {
    const { width, height } = this.size();
    const c = new THREE.Raycaster();
    c.setFromCamera(new THREE.Vector2((x / width) * 2 - 1, 1 - (y / height) * 2), this.camera() as THREE.PerspectiveCamera);
    return c.ray;
  }

  /** Nearest visible surface, honouring the section plane. */
  surface(ray: THREE.Ray): Surface | null {
    let near = -Infinity, far = Infinity;
    const clip = this.clip();
    if (clip) {
      const d = ray.direction.dot(clip.normal), s = clip.offset - ray.origin.dot(clip.normal);
      if (Math.abs(d) < 1e-12) { if (s < 0) far = -Infinity; }
      else if (d > 0) far = s / d; else near = s / d;
    }
    const at = new THREE.Vector3();
    const order: { leaf: Leaf; entry: number }[] = [];
    for (const leaf of this.leaves()) {
      if (leaf.hidden || !leaf.part.indices.length) continue;
      if (leaf.box.containsPoint(ray.origin)) order.push({ leaf, entry: 0 });
      else if (ray.intersectBox(leaf.box, at)) order.push({ leaf, entry: at.distanceTo(ray.origin) });
    }
    order.sort((a, b) => a.entry - b.entry);
    let best: Surface | null = null;
    for (const { leaf, entry } of order) {
      if (best && entry > best.distance) break;
      const local = ray.clone().applyMatrix4(leaf.inverse);
      if (clip && !leaf.uncut && (clip.only || far < 0)) continue;
      const lo = leaf.uncut ? 0 : Math.max(near, 0), hi = Math.min(leaf.uncut ? Infinity : far, best?.distance ?? Infinity);
      const h = leaf.part.bvh?.raycastFirst(local, THREE.DoubleSide, lo, hi);
      if (!h || h.faceIndex == null) continue;
      const point = h.point.clone().applyMatrix4(leaf.matrix);
      const distance = point.distanceTo(ray.origin);
      if (!best || distance < best.distance) best = { leaf, distance, point, triangle: h.faceIndex };
    }
    return best;
  }

  pick(x: number, y: number, filter: PickFilter): Hit | null {
    const ray = this.ray(x, y);
    const s = this.surface(ray);
    const cap = this.cap(ray, SNAP * this.pixel(s?.point ?? ray.origin));
    if (cap && (!s || cap.point.distanceTo(ray.origin) <= s.distance + 1e-9)) {
      if (filter === 'edge') return null;
      const p = cap.corner ?? cap.point;
      return { leaf: cap.leaf, label: cap.corner ? ['Corner of the section contour', 'Eckpunkt der Schnittkontur'] : ['Point on cut surface', 'Punkt auf Schnittfläche'], pick: { doc: cap.leaf.doc, node: cap.leaf.node, kind: 'point', index: 0, point: p.toArray() } };
    }
    if (s) return this.refine(s, x, y, filter);
    if (filter === 'face') return null;
    // Slightly beside the silhouette: still allow edges to be caught.
    for (const [dx, dy] of [[-5, 0], [5, 0], [0, -5], [0, 5], [-4, -4], [4, 4], [-4, 4], [4, -4]]) {
      const n = this.surface(this.ray(x + dx, y + dy));
      const hit = n && this.refine(n, x, y, filter);
      if (hit && hit.pick.kind !== 'face') return hit;
    }
    return null;
  }

  /** World size of one pixel at `p`. */
  pixel(p: THREE.Vector3): number {
    const c = this.camera(), h = this.size().height;
    if (c instanceof THREE.OrthographicCamera) return (c.top - c.bottom) / h;
    const d = Math.abs(p.clone().applyMatrix4(c.matrixWorldInverse).z);
    return (2 * d * Math.tan(THREE.MathUtils.degToRad((c as THREE.PerspectiveCamera).fov / 2))) / h;
  }

  private refine(s: Surface, x: number, y: number, filter: PickFilter): Hit {
    const { leaf } = s, { part } = leaf;
    const face = part.faceOfTriangle(s.triangle);
    const base = { doc: leaf.doc, node: leaf.node };
    const index = (k: number) => part.indices[s.triangle * 3 + k];
    const asFace = (): Hit => {
      const n = new THREE.Vector3();
      // Interpolate the smooth normal at the hit point.
      const v = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(part.positions, index(k) * 3));
      const b = new THREE.Vector3();
      THREE.Triangle.getBarycoord(s.point.clone().applyMatrix4(leaf.inverse), v[0], v[1], v[2], b);
      b.toArray().forEach((w, k) => n.addScaledVector(new THREE.Vector3().fromArray(part.normals, index(k) * 4).divideScalar(32767), w));
      n.transformDirection(leaf.matrix);
      return { leaf, label: ['Face', 'Fläche'], pick: { ...base, kind: 'face', index: face, point: s.point.toArray(), normal: n.toArray() } };
    };
    if (filter === 'face') return asFace();

    const { width, height } = this.size();
    const m = new THREE.Matrix4().multiplyMatrices((this.camera() as THREE.PerspectiveCamera).projectionMatrix, this.camera().matrixWorldInverse).multiply(leaf.matrix);
    const screen = (a: ArrayLike<number>, i: number) => {
      const p = new THREE.Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]).applyMatrix4(m);
      return [((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height] as const;
    };
    const clip = this.clip();
    const kept = (p: THREE.Vector3) => !clip || leaf.uncut || p.dot(clip.normal) <= clip.offset + 1e-6 * (1 + Math.abs(clip.offset));
    const world = (a: ArrayLike<number>, i: number) => new THREE.Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]).applyMatrix4(leaf.matrix);

    let edge = -1, edgeDistance = filter === 'edge' ? Infinity : SNAP, onEdge = s.point;
    const ends: { point: THREE.Vector3; mid: boolean; d: number; edge: number }[] = [];
    let mesh: THREE.Vector3 | null = null, meshDistance = filter === 'point' ? SNAP : 4.5;
    for (let k = part.faceEdgeStart[face]; k < part.faceEdgeStart[face + 1]; k++) {
      const e = part.faceEdges[k], a = part.edgeStart[e], z = part.edgeStart[e + 1];
      let [px, py] = z > a ? screen(part.edgePoints, a) : [0, 0];
      for (let i = a; i + 1 < z; i++) {
        const [qx, qy] = screen(part.edgePoints, i + 1);
        const l = (qx - px) ** 2 + (qy - py) ** 2;
        const t = l > 0 ? THREE.MathUtils.clamp(((x - px) * (qx - px) + (y - py) * (qy - py)) / l, 0, 1) : 0;
        const d = Math.hypot(x - px - t * (qx - px), y - py - t * (qy - py));
        if (d < edgeDistance) {
          const p = world(part.edgePoints, i).lerp(world(part.edgePoints, i + 1), t);
          if (kept(p)) { edge = e; edgeDistance = d; onEdge = p; }
        }
        if (this.points && part.meshed && i + 2 < z && filter !== 'edge') {
          // Close together, such points would leave nothing of the edge to be caught.
          const near = Math.hypot(qx - x, qy - y);
          if (near < meshDistance && (filter === 'point' || l > 11 ** 2)) {
            const p = world(part.edgePoints, i + 1);
            if (kept(p)) { mesh = p; meshDistance = near; }
          }
        }
        [px, py] = [qx, qy];
      }
      if (filter !== 'edge' && z > a) {
        const near = (i: number) => { const [sx, sy] = screen(part.edgePoints, i); return Math.hypot(sx - x, sy - y); };
        for (const i of [a, z - 1]) ends.push({ point: world(part.edgePoints, i), mid: false, d: near(i), edge: e });
        if (filter === 'point' && z - a === 2) {
          const p = world(part.edgePoints, a).lerp(world(part.edgePoints, a + 1), 0.5);
          const q = p.clone().applyMatrix4(leaf.inverse).applyMatrix4(m);
          ends.push({ point: p, mid: true, edge: e, d: Math.hypot(((q.x + 1) / 2) * width - x, ((1 - q.y) / 2) * height - y) });
        }
      }
    }
    const corner = ends.filter((c) => c.d < SNAP && kept(c.point)).sort((a, b) => a.d - b.d)[0];
    if (mesh && !(corner && corner.d <= meshDistance)) return { leaf, label: ['Point of the mesh', 'Netzpunkt'], pick: { ...base, kind: 'point', index: 0, point: mesh.toArray() } };
    if (corner) {
      if (corner.mid) return { leaf, label: ['Middle of edge', 'Kantenmitte'], pick: { ...base, kind: 'point', index: 0, point: corner.point.toArray(), on: { kind: 'edge', index: corner.edge } } };
      const v = this.vertexAt(leaf, corner.point);
      if (v >= 0) return { leaf, label: ['Corner', 'Eckpunkt'], pick: { ...base, kind: 'vertex', index: v, point: corner.point.toArray() } };
    }
    if (filter === 'point') {
      const p = edge >= 0 ? onEdge : s.point;
      return { leaf, label: edge >= 0 ? ['Point on edge', 'Punkt auf Kante'] : ['Point on face', 'Punkt auf Fläche'], pick: { ...base, kind: 'point', index: 0, point: p.toArray(), on: edge >= 0 ? { kind: 'edge', index: edge } : { kind: 'face', index: face } } };
    }
    if (edge >= 0) return { leaf, label: ['Edge', 'Kante'], pick: { ...base, kind: 'edge', index: edge, point: onEdge.toArray() } };
    return asFace();
  }

  private vertexAt(leaf: Leaf, p: THREE.Vector3): number {
    const l = p.clone().applyMatrix4(leaf.inverse), v = leaf.part.vertices;
    const size = leaf.part.box.getSize(new THREE.Vector3()).length();
    let best = -1, d = (size * 1e-5) ** 2;
    for (let i = 0; i < v.length; i += 3) {
      const q = (v[i] - l.x) ** 2 + (v[i + 1] - l.y) ** 2 + (v[i + 2] - l.z) ** 2;
      if (q <= d) { d = q; best = i / 3; }
    }
    return best;
  }
}
