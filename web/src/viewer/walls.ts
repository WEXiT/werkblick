import * as THREE from 'three';
import type { Vec3 } from '../api';

/** One plane of the section controls; exactly the active one cuts. */
export interface Wall { key: string; normal: Vec3; offset: number; color: string; active: boolean; label: string }
export interface WallEvent { wall: Wall; kind: 'select' | 'flip' | 'move'; offset: number }
export interface Grab { wall: Wall; part: 'head' | 'shaft' | 'wall'; point: THREE.Vector3 }

interface Built { wall: Wall; center: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3; normal: THREE.Vector3; corners: Vec3[]; mesh: THREE.Mesh }
type Project = (p: Vec3) => { x: number; y: number };

const ARROW = 78; // pixels
const HEAD = 0.7; // where the arrow's head begins
const srgb = (c: string) => new THREE.Color(c).convertLinearToSRGB();

/** The three coordinate planes around the model, to be chosen and dragged. */
export class Walls {
  /** Hidden by the model where it is in front. */
  readonly planes = new THREE.Group();
  /** Always on top. */
  readonly handles = new THREE.Group();
  private built: Built[] = [];
  private arrow: THREE.Group | null = null;
  private labels: THREE.Sprite[] = [];
  private limit = 1;
  private hot = '';

  constructor(private readonly line: (points: Vec3[], color: string, width: number) => THREE.Object3D | null) {}

  set(walls: Wall[], box: THREE.Box3) {
    this.clear();
    if (box.isEmpty()) return;
    const middle = box.getCenter(new THREE.Vector3()), half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const margin = half.length() * 0.09;
    this.limit = half.length() * 0.4;
    for (const wall of walls) {
      const normal = new THREE.Vector3(...wall.normal).normalize();
      const up = Math.abs(normal.z) > 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
      const u = up.clone().cross(normal).normalize(), v = normal.clone().cross(u);
      const reach = (d: THREE.Vector3) => Math.abs(d.x) * half.x + Math.abs(d.y) * half.y + Math.abs(d.z) * half.z + margin;
      const center = middle.clone().addScaledVector(normal, wall.offset - middle.dot(normal));
      u.multiplyScalar(reach(u));
      v.multiplyScalar(reach(v));
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => center.clone().addScaledVector(u, a).addScaledVector(v, b).toArray());
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(corners.flat(), 3)).setIndex([0, 1, 2, 0, 2, 3]);
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: srgb(wall.color), side: THREE.DoubleSide, transparent: true, depthWrite: false }));
      mesh.renderOrder = 3;
      this.planes.add(mesh);
      const rim = this.line([...corners, corners[0]], wall.color, wall.active ? 2.5 : 1.4);
      if (rim) this.planes.add(rim);
      this.built.push({ wall, center, u, v, normal, corners, mesh });
      const corner = new THREE.Vector3(...corners[2]);
      if (wall.active) this.arrow = this.buildArrow(corner, normal);
      if (wall.label) {
        const s = letter(wall.label, wall.color);
        s.position.copy(wall.active ? new THREE.Vector3(...corners[0]) : corner);
        this.labels.push(s);
        this.handles.add(s);
      }
    }
    this.shade();
  }

  private buildArrow(at: THREE.Vector3, normal: THREE.Vector3): THREE.Group {
    const g = new THREE.Group(), m = new THREE.MeshBasicMaterial({ color: srgb('#e0392d'), depthTest: false, transparent: true });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, HEAD, 16), m);
    shaft.position.y = HEAD / 2;
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.11, 1 - HEAD, 24), m);
    head.position.y = (1 + HEAD) / 2;
    g.add(shaft, head);
    g.position.copy(at);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
    this.handles.add(g);
    return g;
  }

  /** Keeps arrow and letters equally large on the screen. */
  scale(pixel: (p: THREE.Vector3) => number) {
    if (this.arrow) this.arrow.scale.setScalar(Math.min(pixel(this.arrow.position) * ARROW, this.limit));
    for (const s of this.labels) s.scale.setScalar(pixel(s.position) * 24);
  }

  /** What the mouse would take hold of. `blocked`: the model is under it. */
  at(x: number, y: number, ray: THREE.Ray, blocked: boolean, project: Project): Grab | null {
    const near = (a: Vec3, b: Vec3) => {
      const p = project(a), q = project(b), dx = q.x - p.x, dy = q.y - p.y, l = dx * dx + dy * dy;
      const t = l > 0 ? Math.min(1, Math.max(0, ((x - p.x) * dx + (y - p.y) * dy) / l)) : 0;
      return { t, d: Math.hypot(x - p.x - t * dx, y - p.y - t * dy) };
    };
    const active = this.built.find((b) => b.wall.active);
    if (active && this.arrow) {
      const from = this.arrow.position, to = from.clone().addScaledVector(active.normal, this.arrow.scale.y);
      const { t, d } = near(from.toArray(), to.toArray());
      if (d < 11) return { wall: active.wall, part: t > HEAD ? 'head' : 'shaft', point: from.clone().lerp(to, t) };
    }
    let best: Grab | null = null, distance = 7;
    // Idle walls often line up with the model's own edges; those come first.
    for (const b of this.built) if (b.wall.active || !blocked) for (let i = 0; i < 4; i++) {
      const p = b.corners[i], q = b.corners[(i + 1) % 4], { t, d } = near(p, q);
      if (d < distance) { distance = d; best = { wall: b.wall, part: 'wall', point: new THREE.Vector3(...p).lerp(new THREE.Vector3(...q), t) }; }
    }
    if (best || blocked) return best;
    let depth = Infinity;
    for (const b of this.built) {
      const hit = ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(b.normal, b.center), new THREE.Vector3());
      if (!hit) continue;
      const r = hit.clone().sub(b.center), away = hit.distanceTo(ray.origin);
      if (Math.abs(r.dot(b.u)) <= b.u.lengthSq() && Math.abs(r.dot(b.v)) <= b.v.lengthSq() && away < depth) {
        depth = away;
        best = { wall: b.wall, part: 'wall', point: hit };
      }
    }
    return best;
  }

  /** Emphasises the wall under the mouse; returns whether anything changed. */
  hover(key: string): boolean {
    if (key === this.hot) return false;
    this.hot = key;
    this.shade();
    return true;
  }

  private shade() {
    for (const b of this.built) (b.mesh.material as THREE.MeshBasicMaterial).opacity = (b.wall.active ? 0.15 : 0.05) + (b.wall.key === this.hot ? 0.12 : 0);
  }

  private clear() {
    for (const g of [this.planes, this.handles]) {
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!(o instanceof THREE.Sprite)) m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose();
      });
      g.clear();
    }
    this.built = [];
    this.labels = [];
    this.arrow = null;
  }
}

const textures = new Map<string, THREE.Texture>();
/** A letter facing the viewer, one unit in size. */
export function letter(text: string, color: string): THREE.Sprite {
  const key = text + color;
  let map = textures.get(key);
  if (!map) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d')!;
    x.font = '600 46px "Segoe UI", sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillStyle = color;
    x.fillText(text, 32, 34);
    textures.set(key, (map = new THREE.CanvasTexture(c)));
  }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false }));
  s.renderOrder = 12;
  return s;
}
