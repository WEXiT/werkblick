import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { Vec3 } from '../api';

/** Part of a circle: from `u` towards `v`, both of unit length and at right angles. */
export interface Arc { center: Vec3; u: Vec3; v: Vec3; radius: number; angle: number }

export const onArc = ({ center, u, v, radius }: Arc, t: number): Vec3 =>
  center.map((c, i) => c + radius * (Math.cos(t) * u[i] + Math.sin(t) * v[i])) as Vec3;
export const arcPoints = (arc: Arc, steps = 24): Vec3[] => Array.from({ length: steps + 1 }, (_, i) => onArc(arc, (arc.angle * i) / steps));

const HEAD = 13, HALF = 0.19; // length in pixels, half width relative to it

/**
 * Dimension line with arrows as on a technical drawing: flat, always equally
 * large on the screen, and outside pointing inwards where space is short.
 */
export class Dimension extends THREE.Group {
  private readonly at: (s: number) => THREE.Vector3;
  private readonly length: number;
  private readonly steps: number;
  private readonly line: LineSegments2;
  private readonly heads: { mesh: THREE.Mesh; end: number; inward: number }[] = [];

  /** `arrows`: whether the start and the end carry one. */
  constructor(path: [Vec3, Vec3] | Arc, arrows: [boolean, boolean], color: string, width: number) {
    super();
    // Relative to the start: GPU precision is limited to 32 bit.
    if (Array.isArray(path)) {
      const from = new THREE.Vector3(...path[0]), way = new THREE.Vector3(...path[1]).sub(from);
      this.position.copy(from);
      this.length = way.length();
      way.normalize();
      this.at = (s) => way.clone().multiplyScalar(s);
      this.steps = 1;
    } else {
      const from = new THREE.Vector3(...onArc(path, 0));
      this.position.copy(from);
      this.length = path.radius * path.angle;
      this.at = (s) => new THREE.Vector3(...onArc(path, s / path.radius)).sub(from);
      this.steps = Math.max(8, Math.ceil(path.angle * 24));
    }
    const paint = new THREE.Color(color).convertLinearToSRGB();
    // Two more segments for the tails of arrows standing outside
    this.line = new LineSegments2(new LineSegmentsGeometry().setPositions(new Float32Array((this.steps + 2) * 6)),
      new LineMaterial({ color: paint, linewidth: width, depthTest: false, transparent: true }));
    this.line.renderOrder = 10;
    this.line.frustumCulled = false;
    this.add(this.line);
    const shape = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -HALF, -1, 0, HALF, -1, 0], 3));
    arrows.forEach((on, i) => {
      if (!on) return;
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
