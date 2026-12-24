import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { Vec3 } from '../api';
import { figure, HEAD, middle, type Dimensioned, type Place } from '../placing';

/** Part of a circle: from `u` towards `v`, both of unit length and at right angles. */
export interface Arc { center: Vec3; u: Vec3; v: Vec3; radius: number; angle: number }

export const onArc = ({ center, u, v, radius }: Arc, t: number): Vec3 =>
  center.map((c, i) => c + radius * (Math.cos(t) * u[i] + Math.sin(t) * v[i])) as Vec3;
export const arcPoints = (arc: Arc, steps = 24): Vec3[] => Array.from({ length: steps + 1 }, (_, i) => onArc(arc, (arc.angle * i) / steps));

const HALF = 0.24; // half width of an arrow relative to its length

const arrow = () => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -HALF, -1, 0, HALF, -1, 0], 3));

/** Dimension line, arrows and auxiliary lines of a text that can be dragged; the arrows are flat and always turned to the viewer. */
export class Callout extends THREE.Group {
  private readonly line: LineSegments2;
  private readonly heads: THREE.Mesh[];
  private readonly at: Vec3;
  /** Ends of everything drawn, for the depth range */
  ends: Vec3[] = [];

  constructor(private readonly what: Dimensioned, private readonly place: () => Place | undefined, color: string, width: number) {
    super();
    this.at = middle(what);
    this.position.set(...this.at); // GPU precision is limited to 32 bit.
    const paint = new THREE.Color(color).convertLinearToSRGB();
    this.line = new LineSegments2(new LineSegmentsGeometry().setPositions(new Float32Array(5 * 6)), new LineMaterial({ color: paint, linewidth: width, depthTest: false, transparent: true }));
    this.line.renderOrder = 10;
    const shape = arrow();
    this.heads = Array.from({ length: what.kind === 'round' && what.radial ? 1 : 2 }, () => new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ color: paint, side: THREE.DoubleSide, depthTest: false, transparent: true })));
    for (const h of this.heads) { h.matrixAutoUpdate = false; h.renderOrder = 11; }
    for (const o of [this.line, ...this.heads]) { o.frustumCulled = false; this.add(o); }
  }

  /** Before every frame, see `Dimension`. */
  update(pixel: (p: THREE.Vector3) => number, eye: (p: THREE.Vector3) => THREE.Vector3) {
    const place = this.place();
    this.visible = !!place;
    if (!place) return;
    const f = figure(this.what, place, pixel(this.position)), from = (p: Vec3) => new THREE.Vector3(...p).sub(this.position);
    this.ends = [...f.lines.flat(), f.at];
    const start = this.line.geometry.attributes.instanceStart as THREE.InterleavedBufferAttribute, a = start.data.array;
    f.lines.forEach(([p, q], i) => { from(p).toArray(a, i * 6); from(q).toArray(a, i * 6 + 3); });
    this.line.geometry.instanceCount = f.lines.length;
    start.data.needsUpdate = true;
    this.heads.forEach((mesh, i) => {
      const { tip, back } = f.heads[i], at = new THREE.Vector3(...tip), size = pixel(at) * HEAD;
      const y = new THREE.Vector3(...back).negate(), x = y.clone().cross(eye(at)).normalize();
      mesh.matrix.makeBasis(x.clone().multiplyScalar(size), y.clone().multiplyScalar(size), x.cross(y).normalize()).setPosition(at.sub(this.position));
      mesh.matrixWorldNeedsUpdate = true;
    });
  }

  dispose() {
    for (const o of this.children as (THREE.Mesh | LineSegments2)[]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }
}

/** The arc of an angle, with arrows of the same kind; where space is short they stand outside, too. */
export class Dimension extends THREE.Group {
  private readonly at: (s: number) => THREE.Vector3;
  private readonly length: number;
  private readonly steps: number;
  private readonly line: LineSegments2;
  private readonly heads: { mesh: THREE.Mesh; end: number; inward: number }[] = [];

  constructor(path: Arc, color: string, width: number) {
    super();
    // Relative to the start: GPU precision is limited to 32 bit.
    const from = new THREE.Vector3(...onArc(path, 0));
    this.position.copy(from);
    this.length = path.radius * path.angle;
    this.at = (s) => new THREE.Vector3(...onArc(path, s / path.radius)).sub(from);
    this.steps = Math.max(8, Math.ceil(path.angle * 24));
    const paint = new THREE.Color(color).convertLinearToSRGB();
    // Two more segments for the tails of arrows standing outside
    this.line = new LineSegments2(new LineSegmentsGeometry().setPositions(new Float32Array((this.steps + 2) * 6)),
      new LineMaterial({ color: paint, linewidth: width, depthTest: false, transparent: true }));
    this.line.renderOrder = 10;
    this.line.frustumCulled = false;
    this.add(this.line);
    const shape = arrow();
    [0, 1].forEach((i) => {
      const mesh = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ color: paint, side: THREE.DoubleSide, depthTest: false, transparent: true }));
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 11;
      this.heads.push({ mesh, end: i ? this.length : 0, inward: i ? -1 : 1 });
      this.add(mesh);
    });
  }

  /** Before every frame. `pixel`: world size of a pixel, `eye`: direction from a point to the viewer. */
  update(pixel: (p: THREE.Vector3) => number, eye: (p: THREE.Vector3) => THREE.Vector3) {
    const size = (s: number) => pixel(this.at(s).add(this.position)) * HEAD;
    const inside = this.length > this.heads.reduce((sum, h) => sum + size(h.end), 0) * 1.4;
    let from = 0, to = this.length;
    const tails: [number, number][] = [];
    for (const { mesh, end, inward } of this.heads) {
      const h = size(end), way = inside ? inward : -inward, tip = this.at(end), base = end + way * h * 0.9;
      if (!inside) tails.push([base, end + way * h * 2]);
      else if (inward > 0) from = base;
      else to = base;
      const y = tip.clone().sub(this.at(end + way * h)).normalize(), x = y.clone().cross(eye(tip.clone().add(this.position))).normalize();
      mesh.matrix.makeBasis(x.multiplyScalar(h), y.clone().multiplyScalar(h), x.clone().cross(y).normalize()).setPosition(tip);
      mesh.matrixWorldNeedsUpdate = true;
    }
    const start = this.line.geometry.attributes.instanceStart as THREE.InterleavedBufferAttribute, a = start.data.array;
    let o = 0;
    const put = (s: number, e: number) => { this.at(s).toArray(a, o); this.at(e).toArray(a, o + 3); o += 6; };
    for (let i = 0; i < this.steps; i++) put(from + ((to - from) * i) / this.steps, from + ((to - from) * (i + 1)) / this.steps);
    tails.forEach(([s, e]) => put(s, e));
    this.line.geometry.instanceCount = this.steps + tails.length;
    start.data.needsUpdate = true;
  }

  dispose() {
    for (const o of this.children as (THREE.Mesh | LineSegments2)[]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }
}
