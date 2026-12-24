// Colouring what lies inside a polygon drawn on the screen: cuts the triangles of
// the parts along the polygon and, if wanted, leaves out what other parts hide.

import * as THREE from 'three';
import type { Leaf, Part } from './model';

/** Pieces of triangles: `of` is the triangle, `at` six numbers for the corners, as weights of its second and third vertex. */
export interface Pieces { of: ArrayLike<number>; at: ArrayLike<number> }
/** `over`: chosen after the material the part has, thus also visible on one with a colour of its own */
export interface Area extends Pieces { id: string; color: string; over: boolean; of: Uint32Array; at: Float32Array }
type P2 = readonly [number, number];
export interface Eye {
  camera: THREE.Camera; width: number; height: number; ray(x: number, y: number): THREE.Ray;
  /** The section, if there is one */
  clip: { normal: THREE.Vector3; offset: number; only: boolean } | null;
  /** Parts that hide others */
  opaque: Leaf[];
}

const WHOLE: P2[] = [[0, 0], [1, 0], [0, 1]];
const cross = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const TINY = 1e-11;

/** The side of a convex polygon where `f` is positive */
function cut(poly: P2[], f: (p: P2) => number): P2[] {
  const out: P2[] = [], d = poly.map((p) => { const v = f(p); return Math.abs(v) < 1e-12 ? 0 : v; });
  for (let i = 0; i < poly.length; i++) {
    const k = (i + 1) % poly.length, [a, b] = [poly[i], poly[k]];
    if (d[i] >= 0) out.push(a);
    if ((d[i] > 0 && d[k] < 0) || (d[i] < 0 && d[k] > 0)) { const t = d[i] / (d[i] - d[k]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return size(out) > TINY ? out : [];
}
function size(p: P2[]): number {
  let s = 0;
  for (let i = 2; i < p.length; i++) s += cross(p[0], p[i - 1], p[i]);
  return Math.abs(s);
}

/** What is left of convex polygons without a triangle */
function without(list: P2[][], hole: P2[]): P2[][] {
  const h = cross(hole[0], hole[1], hole[2]) < 0 ? [hole[0], hole[2], hole[1]] : hole, out: P2[][] = [];
  const [u0, u1, v0, v1] = [Math.min(...h.map((p) => p[0])), Math.max(...h.map((p) => p[0])), Math.min(...h.map((p) => p[1])), Math.max(...h.map((p) => p[1]))];
  for (const poly of list) {
    if (poly.every((p) => p[0] <= u0) || poly.every((p) => p[0] >= u1) || poly.every((p) => p[1] <= v0) || poly.every((p) => p[1] >= v1)) { out.push(poly); continue; }
    let rest = poly;
    const parts: P2[][] = [];
    for (let i = 0; i < 3 && rest.length; i++) {
      const [a, b] = [h[i], h[(i + 1) % 3]], o = cut(rest, (p) => -cross(a, b, p));
      if (o.length) parts.push(o);
      rest = cut(rest, (p) => cross(a, b, p));
    }
    rest.length ? out.push(...parts) : out.push(poly);
  }
  return out;
}

const corners = (p: Pieces, i: number): P2[] => [[p.at[i * 6], p.at[i * 6 + 1]], [p.at[i * 6 + 2], p.at[i * 6 + 3]], [p.at[i * 6 + 4], p.at[i * 6 + 5]]];
const byTriangle = (p: Pieces) => {
  const m = new Map<number, number[]>();
  for (let i = 0; i < p.of.length; i++) { const l = m.get(p.of[i]); if (l) l.push(i); else m.set(p.of[i], [i]); }
  return m;
};
/** Only the pieces for which `keep` holds */
export function sift(a: Area, keep: (triangle: number) => boolean): Area | null {
  const of: number[] = [], at: number[] = [];
  for (let i = 0; i < a.of.length; i++) if (keep(a.of[i])) { of.push(a.of[i]); for (let k = 0; k < 6; k++) at.push(a.at[i * 6 + k]); }
  return of.length === a.of.length ? a : of.length ? { ...a, of: Uint32Array.from(of), at: Float32Array.from(at) } : null;
}
/** Takes the pieces away from areas coloured before. */
export function subtract(areas: readonly Area[], p: Pieces): Area[] {
  const taken = byTriangle(p);
  return areas.flatMap((a) => {
    const of: number[] = [], at: number[] = [];
    let changed = false;
    for (let i = 0; i < a.of.length; i++) {
      const holes = taken.get(a.of[i]);
      if (!holes) { of.push(a.of[i]); for (let k = 0; k < 6; k++) at.push(a.at[i * 6 + k]); continue; }
      changed = true;
      let rest = [corners(a, i)];
      for (const h of holes) if (!(rest = without(rest, corners(p, h))).length) break;
      for (const r of rest) for (let k = 2; k < r.length; k++) { of.push(a.of[i]); at.push(...r[0], ...r[k - 1], ...r[k]); }
    }
    return !changed ? [a] : of.length ? [{ ...a, of: Uint32Array.from(of), at: Float32Array.from(at) }] : [];
  });
}

/** Splits any polygon, also one crossing itself, into trapezoids between horizontal lines. */
export function trapezoids(polygon: P2[]): P2[][] {
  const n = polygon.length, edges = polygon.map((a, i) => [a, polygon[(i + 1) % n]] as const).filter(([a, b]) => Math.abs(a[1] - b[1]) > 1e-3).map(([a, b]) => (a[1] < b[1] ? [a, b] : [b, a]) as [P2, P2]);
  const at = ([a, b]: [P2, P2], y: number) => a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]);
  const ys = polygon.map((p) => p[1]);
  for (let i = 0; i < edges.length; i++) for (let k = 0; k < i; k++) {
    const [e, f] = [edges[i], edges[k]], lo = Math.max(e[0][1], f[0][1]), hi = Math.min(e[1][1], f[1][1]);
    if (hi <= lo) continue;
    const d0 = at(e, lo) - at(f, lo), d1 = at(e, hi) - at(f, hi);
    if ((d0 > 0 && d1 < 0) || (d0 < 0 && d1 > 0)) ys.push(lo + ((hi - lo) * d0) / (d0 - d1));
  }
  const lines = ys.sort((a, b) => a - b).filter((y, i, l) => !i || y - l[i - 1] > 1e-3), out: { left: number; right: number; quad: P2[] }[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const [t, b] = [lines[i], lines[i + 1]], mid = (t + b) / 2;
    const row = edges.map((e, k) => [at(e, mid), k] as const).filter(([, k]) => edges[k][0][1] < mid && edges[k][1][1] > mid).sort((p, q) => p[0] - q[0]);
    for (let k = 0; k + 1 < row.length; k += 2) {
      const [left, right] = [row[k][1], row[k + 1][1]], bottom: P2[] = [[at(edges[right], b), b], [at(edges[left], b), b]];
      // The same two sides go on below
      const above = out.find((o) => o.left === left && o.right === right && o.quad[2][1] === t);
      if (above) above.quad.splice(2, 2, ...bottom);
      else out.push({ left, right, quad: [[at(edges[left], t), t], [at(edges[right], t), t], ...bottom] });
    }
  }
  return out.map((o) => o.quad);
}

/** Finds the surface inside the polygon. Runs in slices so that the page stays alive. */
export function* enclosed(leaves: Leaf[], polygon: P2[], eye: Eye, through: boolean): Generator<void, Map<Leaf, { of: number[]; at: number[] }>> {
  const found = new Map<Leaf, { of: number[]; at: number[] }>(), quads = trapezoids(polygon), n = polygon.length;
  const [x0, x1, y0, y1] = [Math.min(...polygon.map((p) => p[0])), Math.max(...polygon.map((p) => p[0])), Math.min(...polygon.map((p) => p[1])), Math.max(...polygon.map((p) => p[1]))];
  const middle = eye.ray((x0 + x1) / 2, (y0 + y1) / 2), parallel = eye.camera instanceof THREE.OrthographicCamera;
  // Lines on the screen are planes in space.
  const plane = (a: P2, b: P2, inside: P2) => {
    const [r, s, i] = [eye.ray(...a), eye.ray(...b), eye.ray(...inside)], far = 1000;
    const o = r.at(far, new THREE.Vector3()), n = r.direction.clone().cross(s.at(far, new THREE.Vector3()).sub(o)).normalize(), p = new THREE.Plane().setFromNormalAndCoplanarPoint(n, o);
    return p.distanceToPoint(i.at(far, new THREE.Vector3())) < 0 ? p.negate() : p;
  };
  const cuts = quads.map((q) => {
    const c: P2 = [(q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, (q[0][1] + q[2][1]) / 2];
    return { top: q[0][1], bottom: q[2][1], planes: q.flatMap((a, i) => { const b = q[(i + 1) % 4]; return Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-6 ? [plane(a, b, c)] : []; }) };
  });
  if (!parallel) {
    const forward = new THREE.Vector3(0, 0, -1).transformDirection(eye.camera.matrixWorld), front = new THREE.Plane().setFromNormalAndCoplanarPoint(forward, middle.at(1e-4, new THREE.Vector3()));
    cuts.forEach((c) => c.planes.push(front));
  }
  const holds = (x: number, y: number) => {
    let on = false;
    for (let i = 0, k = n - 1; i < n; k = i++) { const [a, b] = [polygon[i], polygon[k]]; if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) on = !on; }
    return on;
  };
  const meet = (ax: number, ay: number, bx: number, by: number, c: P2, d: P2) => {
    const s = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
    return s(ax, ay, bx, by, c[0], c[1]) * s(ax, ay, bx, by, d[0], d[1]) <= 0 && s(c[0], c[1], d[0], d[1], ax, ay) * s(c[0], c[1], d[0], d[1], bx, by) <= 0;
  };

  // With very many triangles, a picture of the nearest depths settles all clear cases and saves their rays.
  const left = Math.floor(x0), top = Math.floor(y0), across = Math.ceil(x1) - left + 1, down = Math.ceil(y1) - top + 1;
  const dense = !through && !eye.clip && eye.opaque.length > 0 && eye.opaque.reduce((a, l) => a + l.part.indices.length / 3, 0) > 60_000;
  /** Larger is nearer; linear on the screen */
  const depths = dense ? new Float64Array(across * down).fill(-Infinity) : null;
  const step = eye.ray((x0 + x1) / 2 + 1, (y0 + y1) / 2), pixel = parallel ? step.origin.distanceTo(middle.origin) : step.direction.distanceTo(middle.direction);
  const away = (s: number) => (parallel ? -s : 1 / s);

  let since = performance.now();
  const late = () => performance.now() - since > 40;
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], toEye = new THREE.Vector3(), normal = new THREE.Vector3(), q = new THREE.Vector3(), world = new THREE.Ray(), local = new THREE.Ray();
  const project = (leaf: Leaf) => {
    const { part } = leaf, m = new THREE.Matrix4().multiplyMatrices(eye.camera.projectionMatrix, eye.camera.matrixWorldInverse).multiply(leaf.matrix).elements;
    const count = part.positions.length / 3, sx = new Float64Array(count), sy = new Float64Array(count), sw = new Uint8Array(count), sz = new Float64Array(count);
    const v = new THREE.Matrix4().multiplyMatrices(eye.camera.matrixWorldInverse, leaf.matrix).elements;
    for (let i = 0; i < count; i++) {
      const x = part.positions[i * 3], y = part.positions[i * 3 + 1], h = part.positions[i * 3 + 2], w = m[3] * x + m[7] * y + m[11] * h + m[15];
      sw[i] = w > 1e-9 ? 1 : 0;
      sx[i] = (((m[0] * x + m[4] * y + m[8] * h + m[12]) / w + 1) / 2) * eye.width;
      sy[i] = ((1 - (m[1] * x + m[5] * y + m[9] * h + m[13]) / w) / 2) * eye.height;
      const z = -(v[2] * x + v[6] * y + v[10] * h + v[14]);
      sz[i] = parallel ? -z : 1 / z;
    }
    return { sx, sy, sw, sz };
  };
  if (depths) for (const leaf of eye.opaque) {
    const { sx, sy, sw, sz } = project(leaf), I = leaf.part.indices;
    for (let t = 0; t < I.length; t += 3) {
      if (t % 30_000 === 0 && late()) { yield; since = performance.now(); }
      const [a, b, c] = [I[t], I[t + 1], I[t + 2]];
      if (!sw[a] || !sw[b] || !sw[c]) continue;
      const ax = sx[a] - left, ay = sy[a] - top, bx = sx[b] - left, by = sy[b] - top, cx = sx[c] - left, cy = sy[c] - top, area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-12) continue;
      const l = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), r = Math.min(across - 1, Math.floor(Math.max(ax, bx, cx))), u = Math.max(0, Math.ceil(Math.min(ay, by, cy))), d = Math.min(down - 1, Math.floor(Math.max(ay, by, cy)));
      for (let y = u; y <= d; y++) for (let x = l; x <= r; x++) {
        const p = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / area, q = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area;
        if (p < -1e-9 || q < -1e-9 || p + q > 1 + 1e-9) continue;
        const s = sz[a] + p * (sz[b] - sz[a]) + q * (sz[c] - sz[a]), k = y * across + x;
        if (s > depths[k]) depths[k] = s;
      }
    }
  }
  for (const leaf of leaves) {
    const { part } = leaf, { sx, sy, sw, sz } = project(leaf);
    if (late()) { yield; since = performance.now(); }
    const own = cuts.map((c) => ({ ...c, planes: c.planes.map((k) => k.clone().applyMatrix4(leaf.inverse)) })), of: number[] = [], at: number[] = [];
    const clip = leaf.uncut ? null : eye.clip, offset = leaf.box.getSize(q).length() * 2e-5;

    /** Whether the viewer sees this point of the current triangle */
    const seen = (u: number, v: number): boolean => {
      world.origin.copy(p[0]).multiplyScalar(1 - u - v).addScaledVector(p[1], u).addScaledVector(p[2], v).applyMatrix4(leaf.matrix);
      if (clip && (clip.only || world.origin.dot(clip.normal) > clip.offset)) return false;
      const rest = parallel ? Infinity : toEye.setFromMatrixPosition(eye.camera.matrixWorld).sub(world.origin).length();
      if (parallel) toEye.copy(middle.direction).negate(); else toEye.divideScalar(rest);
      const front = normal.dot(toEye);
      if (eye.clip && front <= 0) return false; // Behind the cut surface
      world.direction.copy(toEye);
      world.origin.addScaledVector(toEye, offset).addScaledVector(normal, front < 0 ? -offset : offset);
      for (const o of eye.opaque) {
        let [near, far] = [0, rest];
        if (eye.clip && !o.uncut) {
          if (eye.clip.only) continue;
          const d = toEye.dot(eye.clip.normal), s = eye.clip.offset - world.origin.dot(eye.clip.normal);
          if (Math.abs(d) < 1e-12) { if (s < 0) continue; } else if (d > 0) far = Math.min(far, s / d); else near = Math.max(near, s / d);
          if (far <= near) continue;
        }
        if (!world.intersectsBox(o.box)) continue;
        if (o.part.bvh!.raycastFirst(local.copy(world).applyMatrix4(o.inverse), THREE.DoubleSide, near, far)) return false;
      }
      return true;
    };
    const px = (t: number[], a: P2): P2 => { const k = 1 - a[0] - a[1]; return [sx[t[0]] * k + sx[t[1]] * a[0] + sx[t[2]] * a[1], sy[t[0]] * k + sy[t[1]] * a[0] + sy[t[2]] * a[1]]; };
    let triangle = 0;
    const add = (a: P2, b: P2, c: P2) => { of.push(triangle); at.push(...a, ...b, ...c); };
    /** 1: all of it is seen, 0: nothing, -1: some, which has been added */
    const look = (t: number[], a: P2, b: P2, c: P2, deep: number): number => {
      const [A, B, C] = [px(t, a), px(t, b), px(t, c)], l = [Math.hypot(A[0] - B[0], A[1] - B[1]), Math.hypot(B[0] - C[0], B[1] - C[1]), Math.hypot(C[0] - A[0], C[1] - A[1])], most = Math.max(...l);
      const g: P2 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3];
      if (depths && most < 3) {
        const x = Math.round((A[0] + B[0] + C[0]) / 3) - left, y = Math.round((A[1] + B[1] + C[1]) / 3) - top;
        if (x > 0 && y > 0 && x < across - 1 && y < down - 1) {
          const far = away(sz[t[0]] * (1 - g[0] - g[1]) + sz[t[1]] * g[0] + sz[t[2]] * g[1]), k = y * across + x, unit = parallel ? pixel : pixel * far;
          const front = normal.dot(parallel ? toEye.copy(middle.direction).negate() : toEye.setFromMatrixPosition(eye.camera.matrixWorld).sub(leaf.box.getCenter(q)).normalize());
          const slack = unit * (0.4 + Math.min(4, Math.sqrt(1 - Math.min(1, front * front)) / Math.max(Math.abs(front), 0.1)));
          if (front > 0.25 && leaf.opacity >= 0.99 && Math.abs(far - away(depths[k])) < slack) return 1;
          if ([k, k - 1, k + 1, k - across, k + across].every((i) => far - away(depths[i]) > slack * 3)) return 0;
        }
      }
      if (most < 24 || deep > 22) {
        const one = seen(...g);
        if (most < 0.8 || deep > 22) return one ? 1 : 0;
        if ([a, b, c].every((e) => seen(e[0] * 0.96 + g[0] * 0.04, e[1] * 0.96 + g[1] * 0.04) === one)) return one ? 1 : 0;
      }
      const k = l.indexOf(most), [d, e, f] = k === 0 ? [a, b, c] : k === 1 ? [b, c, a] : [c, a, b], h: P2 = [(d[0] + e[0]) / 2, (d[1] + e[1]) / 2];
      const r = look(t, d, h, f, deep + 1), s = look(t, h, e, f, deep + 1);
      if (r === s && r >= 0) return r;
      if (r === 1) add(d, h, f);
      if (s === 1) add(h, e, f);
      return -1;
    };

    for (triangle = 0; triangle < part.indices.length / 3; triangle++) {
      if (triangle % 64 === 0 && late()) { yield; since = performance.now(); }
      const t = [part.indices[triangle * 3], part.indices[triangle * 3 + 1], part.indices[triangle * 3 + 2]], ahead = sw[t[0]] && sw[t[1]] && sw[t[2]];
      const [ax, ay, bx, by, cx, cy] = [sx[t[0]], sy[t[0]], sx[t[1]], sy[t[1]], sx[t[2]], sy[t[2]]];
      if (ahead ? Math.max(ax, bx, cx) < x0 || Math.min(ax, bx, cx) > x1 || Math.max(ay, by, cy) < y0 || Math.min(ay, by, cy) > y1 : !sw[t[0]] && !sw[t[1]] && !sw[t[2]]) continue;
      p.forEach((v, k) => v.fromArray(part.positions, t[k] * 3));
      let parts: P2[][] = [];
      let crossed = !ahead;
      for (let i = 0; i < n && !crossed; i++) {
        const [c, d] = [polygon[i], polygon[(i + 1) % n]];
        crossed = meet(ax, ay, bx, by, c, d) || meet(bx, by, cx, cy, c, d) || meet(cx, cy, ax, ay, c, d);
      }
      if (!crossed && holds(ax, ay)) parts = [WHOLE];
      else {
        if (!crossed) {
          const [u, v] = polygon[0], s = [(bx - ax) * (v - ay) - (by - ay) * (u - ax), (cx - bx) * (v - by) - (cy - by) * (u - bx), (ax - cx) * (v - cy) - (ay - cy) * (u - cx)];
          if (!(s.every((k) => k > 0) || s.every((k) => k < 0))) continue;
        }
        for (const { planes, top, bottom } of own) {
          if (ahead && (Math.max(ay, by, cy) < top || Math.min(ay, by, cy) > bottom)) continue;
          let poly = WHOLE;
          for (const k of planes) {
            const [d0, d1, d2] = p.map((v) => k.distanceToPoint(v));
            if (!(poly = cut(poly, ([u, v]) => d0 + u * (d1 - d0) + v * (d2 - d0))).length) break;
          }
          if (poly.length) parts.push(poly);
        }
      }
      if (!parts.length) continue;
      normal.copy(p[1]).sub(p[0]).cross(q.copy(p[2]).sub(p[0])).transformDirection(leaf.matrix);
      if (normal.lengthSq() < 0.5) continue;
      if (leaf.matrix.determinant() < 0) normal.negate();
      for (const poly of parts) for (let k = 2; k < poly.length; k++) if (through || look(t, poly[0], poly[k - 1], poly[k], 0) === 1) add(poly[0], poly[k - 1], poly[k]);
    }
    if (of.length) found.set(leaf, { of, at });
  }
  return found;
}

/** The surface of some pieces, a little in front of nothing: exactly on the part */
export function pieces(part: Part, a: Pieces, list: number[]): THREE.BufferGeometry {
  const position = new Float32Array(list.length * 9), normal = new Float32Array(list.length * 9), index: number[] = [];
  list.forEach((i, o) => {
    const t = a.of[i] * 3, v = [part.indices[t], part.indices[t + 1], part.indices[t + 2]];
    for (let c = 0; c < 3; c++) {
      const u = a.at[i * 6 + c * 2], w = a.at[i * 6 + c * 2 + 1], k = 1 - u - w, at = o * 9 + c * 3;
      for (let x = 0; x < 3; x++) {
        position[at + x] = part.positions[v[0] * 3 + x] * k + part.positions[v[1] * 3 + x] * u + part.positions[v[2] * 3 + x] * w;
        normal[at + x] = (part.normals[v[0] * 4 + x] * k + part.normals[v[1] * 4 + x] * u + part.normals[v[2] * 4 + x] * w) / 32767;
      }
      index.push(o * 3 + c);
    }
  });
  return new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(position, 3)).setAttribute('normal', new THREE.BufferAttribute(normal, 3)).setIndex(index);
}

/** A part whose triangles are replaced so that its areas have triangles of their own, see `Cut` in `export/mod.rs`. */
export interface CutMesh { skip: number[]; points: number[]; normals: number[]; tris: [number, number, number, number][]; colors: string[] }

/** Cuts the mesh of a part along its areas and keeps it closed: neighbours share all corners. */
export function split(part: Part, areas: readonly Area[]): CutMesh {
  const { positions: P, indices: I } = part, n = P.length / 3, faces = part.faceStart.length - 1;
  const tol = Math.max(part.box.getSize(new THREE.Vector3()).length() * 4e-7, 1e-9), cell = tol * 8;
  // Points closer than `tol` are one.
  const grid = new Map<number, number[]>(), points: number[] = [];
  const near = (x: number, y: number, z: number, add: boolean): number => {
    const c = [x, y, z].map((v) => v / cell), b = c.map(Math.floor), side = c.map((v, i) => (v - b[i] < 0.2 ? -1 : v - b[i] > 0.8 ? 1 : 0));
    const key = (i: number, j: number, k: number) => (Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791)) >>> 0;
    for (let m = 0; m < 8; m++) {
      if ((m & 1 && !side[0]) || (m & 2 && !side[1]) || (m & 4 && !side[2])) continue;
      for (const i of grid.get(key(b[0] + (m & 1 ? side[0] : 0), b[1] + (m & 2 ? side[1] : 0), b[2] + (m & 4 ? side[2] : 0))) ?? []) if (Math.hypot(points[i * 3] - x, points[i * 3 + 1] - y, points[i * 3 + 2] - z) <= tol) return i;
    }
    if (!add) return -1;
    const i = points.length / 3, k = key(b[0], b[1], b[2]), l = grid.get(k);
    points.push(x, y, z);
    if (l) l.push(i); else grid.set(k, [i]);
    return i;
  };
  const vertex = (v: number, add: boolean) => near(P[v * 3], P[v * 3 + 1], P[v * 3 + 2], add);
  /** Whether a point lies between two others; how far along */
  const between = (a: number, b: number, c: number): number => {
    if (c === a || c === b) return 0;
    const d = [0, 1, 2].map((k) => points[b * 3 + k] - points[a * 3 + k]), e = [0, 1, 2].map((k) => points[c * 3 + k] - points[a * 3 + k]);
    const l = d[0] ** 2 + d[1] ** 2 + d[2] ** 2, t = (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / l;
    return t > 0 && t < 1 && Math.hypot(e[0] - d[0] * t, e[1] - d[1] * t, e[2] - d[2] * t) <= tol ? t : 0;
  };

  interface Work { base: number[]; polys: { ids: number[]; face: number }[]; spots: Map<number, P2> }
  const work = new Map<number, Work>(), edges = new Map<string, Set<number>>(), edge = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const lists = areas.map(byTriangle), touched = new Set(lists.flatMap((l) => [...l.keys()]));
  const begin = (t: number): Work => {
    const v = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]], base = v.map((i) => vertex(i, true));
    return { base, polys: [], spots: new Map(base.map((id, i) => [id, WHOLE[i]])) };
  };
  for (const t of touched) work.set(t, begin(t));
  for (const [t, w] of work) {
    const v = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]], face = part.faceOfTriangle(t);
    const add = (poly: P2[], face: number) => w.polys.push({ face, ids: poly.map((p) => {
      const k = 1 - p[0] - p[1], [x, y, z] = [0, 1, 2].map((c) => P[v[0] * 3 + c] * k + P[v[1] * 3 + c] * p[0] + P[v[2] * 3 + c] * p[1]), id = near(x, y, z, true);
      if (!w.spots.has(id)) w.spots.set(id, p);
      return id;
    }) });
    let rest = [WHOLE];
    lists.forEach((l, a) => { for (const i of l.get(t) ?? []) { const c = corners(areas[a], i); add(cross(c[0], c[1], c[2]) < 0 ? [c[0], c[2], c[1]] : c, faces + a); rest = without(rest, c); } });
    rest.forEach((r) => add(r, face));
    for (let i = 0; i < 3; i++) {
      const [a, b] = [w.base[i], w.base[(i + 1) % 3]];
      for (const id of w.spots.keys()) if (between(a, b, id)) { const k = edge(a, b), s = edges.get(k); if (s) s.add(id); else edges.set(k, new Set([id])); }
    }
  }
  // Neighbours take over the corners on their edges.
  const known = new Int32Array(n).fill(-2), at = (v: number) => (known[v] === -2 ? (known[v] = vertex(v, false)) : known[v]);
  for (let t = 0; t < I.length / 3; t++) if (!work.has(t)) {
    const b = [at(I[t * 3]), at(I[t * 3 + 1]), at(I[t * 3 + 2])];
    if (![0, 1, 2].some((i) => b[i] >= 0 && b[(i + 1) % 3] >= 0 && edges.has(edge(b[i], b[(i + 1) % 3])))) continue;
    const w = begin(t);
    w.polys.push({ ids: [...w.base], face: part.faceOfTriangle(t) });
    work.set(t, w);
  }

  const out: CutMesh = { skip: [...work.keys()], points: [], normals: [], tris: [], colors: areas.map((a) => a.color) };
  for (const [t, w] of work) {
    const v = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]], ids = new Set(w.spots.keys()), index = new Map<number, number>();
    for (let i = 0; i < 3; i++) for (const id of edges.get(edge(w.base[i], w.base[(i + 1) % 3])) ?? []) ids.add(id);
    // Sorted along the longest side, only few have to be compared.
    const sort = [0, 1, 2].map((k) => { const l = w.base.map((b) => points[b * 3 + k]); return Math.max(...l) - Math.min(...l); }), axis = sort.indexOf(Math.max(...sort));
    const row = [...ids].sort((a, b) => points[a * 3 + axis] - points[b * 3 + axis]), key = row.map((i) => points[i * 3 + axis]);
    const from = (x: number) => { let [lo, hi] = [0, key.length]; while (lo < hi) { const m = (lo + hi) >> 1; key[m] < x ? (lo = m + 1) : (hi = m); } return lo; };
    const put = (x: number, y: number, z: number) => {
      // Normal at this place of the triangle
      const A = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(P, v[k] * 3)), b = THREE.Triangle.getBarycoord(new THREE.Vector3(x, y, z), A[0], A[1], A[2], new THREE.Vector3()) ?? new THREE.Vector3(1, 0, 0);
      out.points.push(x, y, z);
      out.normals.push(...[0, 1, 2].map((c) => Math.round(part.normals[v[0] * 4 + c] * b.x + part.normals[v[1] * 4 + c] * b.y + part.normals[v[2] * 4 + c] * b.z)));
      return n + out.points.length / 3 - 1;
    };
    const place = (id: number) => { let i = index.get(id); if (i === undefined) index.set(id, (i = w.base.includes(id) ? v[w.base.indexOf(id)] : put(points[id * 3], points[id * 3 + 1], points[id * 3 + 2]))); return i; };
    for (const { ids: poly, face } of w.polys) {
      const ring: number[] = [];
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length];
        if (a === b) return;
        ring.push(a);
        const [lo, hi] = [points[a * 3 + axis], points[b * 3 + axis]].sort((p, q) => p - q), on: [number, number][] = [];
        for (let k = from(lo - tol); k < row.length && key[k] <= hi + tol; k++) { const s = between(a, b, row[k]); if (s) on.push([s, row[k]]); }
        on.sort((p, q) => p[0] - q[0]).forEach(([, id]) => ring.push(id));
      });
      if (ring.length < 3) continue;
      if (ring.length === 3) { out.tris.push([place(ring[0]), place(ring[1]), place(ring[2]), face]); continue; }
      const mid = [0, 1, 2].map((k) => poly.reduce((s, i) => s + points[i * 3 + k], 0) / poly.length), c = put(mid[0], mid[1], mid[2]);
      ring.forEach((a, i) => out.tris.push([c, place(a), place(ring[(i + 1) % ring.length]), face]));
    }
  }
  return out;
}
