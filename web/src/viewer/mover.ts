import * as THREE from 'three';
import type { Vec3 } from '../api';

const LENGTH = 84, FROM = 0.16, HEAD = 0.76; // pixels, shares of the length
const DIRECTIONS = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const WHITE = new THREE.Color(1, 1, 1);
type Project = (p: Vec3) => { x: number; y: number };

/** Ring whose far half is pale */
const ringMaterial = (color: THREE.Color) => new THREE.ShaderMaterial({
  uniforms: { uColor: { value: color }, uEye: { value: new THREE.Vector3() } }, depthTest: false, transparent: true,
  vertexShader: 'uniform vec3 uEye; varying float vFront; void main() { vFront = dot(mat3(modelMatrix) * position, uEye) / length(modelMatrix[0].xyz); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform vec3 uColor; varying float vFront; void main() { gl_FragColor = vec4(uColor, mix(0.22, 1.0, smoothstep(-0.12, 0.02, vFront))); }',
});

/** Three arrows on the parts to be moved, or rings to turn them, each for one coordinate axis. */
export class Mover {
  readonly group = new THREE.Group();
  private readonly arrows: THREE.Group[];
  private readonly rings: THREE.Mesh<THREE.TorusGeometry, THREE.ShaderMaterial>[];
  private hot = -1;
  /** Rings instead of arrows */
  turning = false;

  constructor(private readonly colors: string[]) {
    this.arrows = colors.map((c, i) => {
      const g = new THREE.Group(), m = new THREE.MeshBasicMaterial({ color: new THREE.Color(c).convertLinearToSRGB(), depthTest: false, transparent: true });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, HEAD - FROM, 16), m), head = new THREE.Mesh(new THREE.ConeGeometry(0.095, 1 - HEAD, 24), m);
      shaft.position.y = (HEAD + FROM) / 2;
      head.position.y = (1 + HEAD) / 2;
      g.add(shaft, head);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), DIRECTIONS[i]);
      return g;
    });
    this.rings = colors.map((c, i) => {
      const r = new THREE.Mesh(new THREE.TorusGeometry(1, 0.018, 12, 96), ringMaterial(new THREE.Color(c).convertLinearToSRGB()));
      r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), DIRECTIONS[i]);
      return r;
    });
    this.group.renderOrder = 20;
    this.group.visible = false;
  }

  get center() { return this.group.position; }

  set(center: THREE.Vector3 | null) {
    this.group.clear();
    if (!center) return;
    this.group.add(...(this.turning ? this.rings : this.arrows));
    this.group.position.copy(center);
  }

  /** Same size on the screen everywhere; an arrow pointing at the viewer is left out. */
  scale(pixel: number, eye: THREE.Vector3) {
    this.group.scale.setScalar(pixel * LENGTH);
    const e = eye.clone().normalize();
    this.arrows.forEach((a, i) => { a.visible = Math.abs(DIRECTIONS[i].dot(e)) < 0.96; });
    for (const r of this.rings) r.material.uniforms.uEye.value.copy(e);
  }

  /** Axis of the arrow or ring under the mouse, or -1 */
  at(x: number, y: number, project: Project): number {
    let best = -1, distance = 10;
    if (!this.group.children.length) return best;
    if (this.turning) {
      const e = this.rings[0].material.uniforms.uEye.value as THREE.Vector3;
      DIRECTIONS.forEach((_, i) => {
        const u = DIRECTIONS[(i + 1) % 3], v = DIRECTIONS[(i + 2) % 3];
        for (let k = 0; k < 120; k++) {
          const a = (k / 60) * Math.PI, d = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
          // The near half goes first where rings cross.
          const back = d.dot(e) < -0.05 ? 5 : 0, q = project(this.center.clone().addScaledVector(d, this.group.scale.x).toArray()), far = Math.hypot(q.x - x, q.y - y) + back;
          if (far < distance) { distance = far; best = i; }
        }
      });
      return best;
    }
    this.arrows.forEach((a, i) => {
      if (!a.visible) return;
      const at = (k: number) => project(this.center.clone().addScaledVector(DIRECTIONS[i], this.group.scale.x * k).toArray());
      const p = at(FROM), q = at(1), dx = q.x - p.x, dy = q.y - p.y, l = dx * dx + dy * dy;
      const t = l > 0 ? Math.min(1, Math.max(0, ((x - p.x) * dx + (y - p.y) * dy) / l)) : 0, d = Math.hypot(x - p.x - t * dx, y - p.y - t * dy);
      if (d < distance) { distance = d; best = i; }
    });
    return best;
  }

  /** Emphasises an arrow or ring; returns whether anything changed. */
  hover(axis: number): boolean {
    if (axis === this.hot) return false;
    this.hot = axis;
    this.arrows.forEach((a, i) => { a.scale.set(i === axis ? 1.5 : 1, 1, i === axis ? 1.5 : 1); });
    this.rings.forEach((r, i) => { r.material.uniforms.uColor.value.set(this.colors[i]).convertLinearToSRGB().lerp(WHITE, i === axis ? 0.45 : 0); });
    return true;
  }

  dispose() {
    for (const r of this.rings) { r.geometry.dispose(); r.material.dispose(); }
    for (const a of this.arrows) for (const m of a.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
  }
}
