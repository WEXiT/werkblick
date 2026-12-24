import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { Container, Move, NodeRef, Pick, Vec3 } from '../api';
import { FILE, type Frame } from '../frame';
import { add, dot, sub } from '../vectors';
import { CameraRig, lookAlong, VIEWS, type Pose, type StandardView } from './camera';
import { Callout, Dimension, type Arc } from './dimension';
import { isClear, lookNumber, lookOf, LOOKS, STRUCTURES, type LightId, type RoomId } from '../materials';
import { Decals, type Decal } from './decals';
import { enclosed, type Area } from './lasso';
import { capMaterial, flags, hatch, light, overlayMaterial, restMaterial, setReal, shared, snapMaterial, surfaceMaterial } from './materials';
import { placeOf } from '../labels';
import type { Dimensioned } from '../placing';
import { keyOf, Model, type DisplayMode, type Leaf } from './model';
import { matrixOf, NONE, same, turnAbout } from '../placed';
import { Mover } from './mover';
import { Room } from './room';
import { SAMPLES, Studio, type Shot } from './studio';
import { letter, Walls, type Grab, type Wall, type WallEvent } from './walls';
import { Picker, type CapHit, type Clip, type Hit, type PickFilter } from './picking';

export interface Theme { top: string; bottom: string; edge: string; accent: string; pick: string; measure: string; cap: string; /** Bright in the middle instead of from top to bottom */ radial: boolean }

/** Lines and points belonging to one measurement. `what` becomes a dimension with arrows; the arc has some, too. */
export interface Drawing { id: string; lines: Vec3[][]; points: Vec3[]; guides?: Vec3[][]; arc?: Arc; what?: Dimensioned; active: boolean }

/** How the parts are to appear, by key. */
export interface Look {
  hidden: ReadonlySet<string>; ghost: ReadonlySet<string>; selected: ReadonlySet<string>; uncut: ReadonlySet<string>;
  paint: ReadonlyMap<string, string>; faces: ReadonlyMap<string, ReadonlyMap<number, string>>; mode: DisplayMode;
  materials: ReadonlyMap<string, string>; faceMaterials: ReadonlyMap<string, ReadonlyMap<number, string>>;
  /** Areas of parts coloured with the lasso */
  areas: ReadonlyMap<string, readonly Area[]>;
  light: LightId; turn: number;
  /** Size of patterns and structures, 1 is usual */
  grain: number;
  /** Room around the parts, and the side they stand on */
  room: RoomId; base: number;
}

/** A face in the colour of its tag. */
export interface Tinted { pick: Pick; color: string }

const AXES: [Vec3, string, string][] = [[[1, 0, 0], '#d8453b', 'X'], [[0, 1, 0], '#3d9a45', 'Y'], [[0, 0, 1], '#3b74d8', 'Z']];

export interface ViewerEvents {
  hover(hit: Hit | null): void;
  click(hit: Hit | null, event: PointerEvent): void;
  /** `hit` is always a face. */
  menu(hit: Hit | null, x: number, y: number): void;
  wall(e: WallEvent): void;
  /** The active decal is being dragged to another place. */
  decal(pick: Pick): void;
  /** A part, or with an arrow (null) the selection, is taken hold of, dragged or turned by this much in all, and let go of. */
  grab(leaf: Leaf | null): void;
  move(by: Move): void;
  drop(cancelled: boolean): void;
  /** A picture for the parts has finished loading */
  pictures(): void;
  /** Called after every rendered frame, e.g. to move labels. */
  frame(): void;
  /** Called before every frame, to choose places for the texts of dimensions. */
  arrange(): void;
}

export class Viewer {
  readonly rig = new CameraRig();
  readonly models = new Map<string, Model>();
  filter: PickFilter = 'auto';
  /** Picking elements (tools) or whole parts (selection). */
  pickParts = true;
  /** Highlights the whole body a face belongs to. */
  pickBodies = false;
  /** Off while a click is to choose something in the model. */
  wallsMovable = true;
  /** Parts follow the mouse. */
  private movesParts = false;
  private readonly mover = new Mover(AXES.map((a) => a[1]));
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world = new THREE.Scene();
  private readonly overlay = new THREE.Scene();
  private readonly sphere = new THREE.Sphere(new THREE.Vector3(), 50);
  private readonly picker: Picker;
  private readonly picks = new THREE.Group();
  private readonly hoverGroup = new THREE.Group();
  /** Points that can be caught, while a tool asks for some */
  private readonly snaps = new THREE.Group();
  private snapsStale = true;
  /** What a click would measure */
  private readonly trial = new THREE.Group();
  private readonly marks = new THREE.Group();
  private readonly drawings = new THREE.Group();
  private readonly system = new THREE.Group();
  private readonly walls = new Walls((p, color, width) => this.fatLine([p], color, width, true));
  /** Encloses everything drawn, for the depth range. */
  private readonly extent = new THREE.Sphere(new THREE.Vector3(), 50);
  private systemOn = false;
  private readonly dimensions: (Dimension | Callout)[] = [];
  private readonly capGroup = new THREE.Group();
  /** What the section has cut away */
  private readonly rest = new THREE.Group();
  private restOf = '';
  private readonly axes: { scene: THREE.Scene; camera: THREE.OrthographicCamera };
  private readonly observer: ResizeObserver;
  private readonly abort = new AbortController();
  private cap: { bvh: MeshBVH; ranges: { leaf: Leaf; first: number; count: number }[]; corners: Float32Array } | null = null;
  private clip: Clip | null = null;
  private theme!: Theme;
  private width = 1;
  private height = 1;
  private dirty = true;
  private frameId = 0;
  private hovered = '';
  /** While a photo or video is made: no working aids, no redrawing in between */
  private recording = false;
  private mode: DisplayMode = 'edges';
  private look: Look | null = null;
  private readonly studio: Studio;
  /** Highlighted parts in the realistic view */
  private readonly glow = new THREE.Group();
  private readonly decals: Decals;
  private readonly room = new Room();
  /** Decal that can be dragged */
  private movable: string | null = null;
  /** The realistic picture no longer fits the view. */
  private stale = true;
  private last = 0;
  private busy = false;
  /** Presentation: turns the model, without any aids */
  private show: { speed: number } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly events: ViewerEvents) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: true });
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV; // only slows down the start
    // Colours are authored and blended in sRGB, as CAD systems display them.
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.autoClear = false;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.rig.rotation.copy(VIEWS.iso);
    this.studio = new Studio(this.renderer);
    this.decals = new Decals(() => { this.decals.refresh(this.mode); this.invalidate(); this.events.pictures(); });
    this.world.add(this.capGroup, this.rest, this.marks, this.walls.planes, this.picks, this.hoverGroup, this.snaps, this.glow, this.room.mesh);
    this.overlay.add(this.system, this.walls.handles, this.drawings, this.trial, this.mover.group);
    this.axes = buildAxes();
    this.picker = new Picker(
      () => this.rig.camera, () => ({ width: this.width, height: this.height }), () => this.leaves(),
      () => this.clip, (r, t) => this.hitCap(r, t));
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas.parentElement!);
    this.resize();
    this.bindInput();
    const loop = (now: number) => {
      this.frameId = requestAnimationFrame(loop);
      if (this.recording) return;
      const moving = this.rig.step(now) || this.spin(now);
      if (moving) this.dirty = this.stale = true;
      if (this.dirty) {
        this.render();
      } else if (this.mode === 'real' && this.studio.samples < SAMPLES) this.improve();
      if (moving) this.dirty = this.stale = true;
      this.last = now;
    };
    this.frameId = requestAnimationFrame(loop);
  }

  dispose() {
    cancelAnimationFrame(this.frameId);
    this.abort.abort();
    this.observer.disconnect();
    this.decals.dispose();
    this.models.forEach((m) => m.dispose());
    this.studio.dispose();
    this.room.dispose();
    this.mover.dispose();
    this.renderer.dispose();
  }

  leaves(): Leaf[] {
    return [...this.models.values()].flatMap((m) => m.leaves);
  }

  visible(): NodeRef[] {
    return this.leaves().filter((l) => !l.hidden).map((l) => ({ doc: l.doc, node: l.node }));
  }

  invalidate() {
    this.dirty = this.stale = true;
  }

  /** Something in front of the model has changed, not the model itself. */
  touch() {
    this.dirty = true;
  }

  private spin(now: number): boolean {
    if (!this.show || !this.show.speed || this.busy) return false;
    const box = this.box(this.leaves().filter((l) => !l.hidden));
    if (box.isEmpty()) return false;
    const q = new THREE.Quaternion().setFromAxisAngle(this.upright(), -THREE.MathUtils.degToRad(this.show.speed) * Math.min(0.1, (now - this.last) / 1000)), c = box.getCenter(new THREE.Vector3());
    this.rig.rotation.premultiply(q).normalize();
    this.rig.target.sub(c).applyQuaternion(q).add(c);
    return true;
  }

  /** Coordinate axis that points up most in the current view */
  private upright(): THREE.Vector3 {
    if (this.room.on) return this.room.up.clone();
    const q = this.toFrame, up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.rig.rotation).applyQuaternion(q.clone().invert());
    const i = up.toArray().reduce((b, x, k, a) => (Math.abs(x) > Math.abs(a[b]) + 1e-6 ? k : b), 0);
    return new THREE.Vector3().setComponent(i, up.getComponent(i) < 0 ? -1 : 1).applyQuaternion(q);
  }

  /** Starts or ends the presentation; `speed` in degrees per second. */
  present(on: { speed: number } | null) {
    if (!!on !== !!this.show) {
      this.setHover(null);
      this.show = on;
      this.fit();
    }
    this.show = on;
    this.invalidate();
  }

  // ------------------------------------------------------------- content

  add(model: Model) {
    this.models.set(model.doc, model);
    this.world.add(model.group);
    this.updateBounds();
    this.invalidate();
  }

  remove(doc: string) {
    const m = this.models.get(doc);
    if (!m) return;
    this.world.remove(m.group);
    m.dispose();
    this.models.delete(doc);
    this.updateBounds();
    this.invalidate();
  }

  /** Applies visibility, transparency, selection and chosen colours. */
  apply(look: Look) {
    const { hidden, ghost, selected, uncut, paint, faces, areas, mode, materials, faceMaterials } = look, old = this.look, real = mode === 'real';
    // Selected parts are highlighted in front of the realistic picture; it can stay.
    const same = real && !!old && (Object.keys(look) as (keyof Look)[]).every((k) => k === 'selected' || look[k] === old[k]);
    this.look = look;
    this.mode = mode;
    this.studio.grain = look.grain;
    if (real && (!old || old.mode !== 'real' || old.light !== look.light || old.turn !== look.turn)) this.studio.setLight(look.light, look.turn);
    for (const m of this.models.values()) {
      for (const l of m.leaves) {
        const k = keyOf(l);
        const base = m.scene.nodes[l.node].color?.[3] ?? 1;
        l.hidden = hidden.has(k);
        l.mark = selected.has(k) ? 2 : 0;
        l.uncut = uncut.has(k);
        l.opacity = ghost.has(k) ? 0.28 : base;
        m.finish(l, { paint: paint.get(k), material: materials.get(k), faces: faces.get(k), faceMaterials: faceMaterials.get(k), areas: areas.get(k) });
      }
      m.setMode(mode);
    }
    this.placeRoom();
    if (!old || (['hidden', 'ghost', 'uncut', 'materials', 'mode'] as const).some((k) => look[k] !== old[k])) this.studio.outdated();
    this.decals.refresh(mode);
    for (const m of (this.capGroup.children.find((o) => Array.isArray((o as THREE.Mesh).material)) as THREE.Mesh | undefined)?.material as THREE.MeshBasicMaterial[] ?? []) this.capColor(m);
    this.hovered = '';
    this.snapsStale = true;
    this.lightUp();
    this.showMover();
    if (same) this.touch(); else this.invalidate();
  }

  /** Puts parts where the user has moved them. `live`: the mouse is still moving. */
  place(moves: ReadonlyMap<string, Move>, live = false) {
    let changed = false;
    for (const m of this.models.values()) for (const l of m.leaves) {
      const to = moves.get(keyOf(l)) ?? null;
      const stays = to === l.move || (to && l.move && same(to, l.move));
      // Let go of: the box is still a rough one.
      if (stays && (live || !this.shifting || !l.move)) continue;
      m.place(l, to, live);
      changed = true;
    }
    if (changed) {
      this.decals.follow();
      this.lightUp();
      this.showMover();
    }
    if (!changed && (live || !this.shifting)) return;
    // The room stays as it is until the part is let go of.
    this.shifting = live;
    this.updateBounds(live);
    this.invalidate();
  }
  private shifting = false;

  /** Dragging a part moves it instead of turning the view. */
  setMoving(on: boolean, turning: boolean) {
    this.movesParts = on;
    this.mover.turning = turning;
    this.mover.group.visible = on;
    this.showMover();
    this.touch();
  }

  private showMover() {
    this.mover.set(this.movesParts ? this.middle(this.leaves().filter((l) => l.mark === 2 && !l.hidden)) : null);
  }

  /** Middle of these parts. It turns with them, so that turning back leads to the same place. */
  middle(leaves: Leaf[], home = false): THREE.Vector3 | null {
    if (!leaves.length) return null;
    const move = leaves[0].move ?? NONE, c = new THREE.Vector3();
    if (leaves.every((l) => same(l.move ?? NONE, move))) {
      leaves.reduce((b, l) => b.union(l.homeBox), new THREE.Box3()).getCenter(c);
      return home ? c : c.applyMatrix4(matrixOf(move));
    }
    if (home) return leaves[0].homeBox.getCenter(c);
    for (const l of leaves) c.add(l.homeBox.getCenter(new THREE.Vector3()).applyMatrix4(matrixOf(l.move ?? NONE)));
    return c.divideScalar(leaves.length);
  }

  private placeRoom() {
    if (this.look) this.room.set(this.look.room, this.look.base, this.box(this.leaves().filter((l) => !l.hidden)), this.mode === 'real');
  }

  /** Looks into the room from the present side with a level horizon, so low that the walls behind the part can be seen. */
  settle() {
    const { up, mesh } = this.room, dir = this.rig.direction, level = dir.clone().projectOnPlane(up);
    if (level.length() < 0.2) level.copy(new THREE.Vector3(0, 0, -1).applyQuaternion(mesh.quaternion.clone().multiply(VIEWS.iso))).projectOnPlane(up);
    const down = THREE.MathUtils.clamp(-dir.dot(up), 0.2, 0.32);
    this.fit(undefined, lookAlong(level.normalize().multiplyScalar(Math.sqrt(1 - down * down)).addScaledVector(up, -down), up));
  }

  private lightUp() {
    clear(this.glow, true);
    if (this.mode !== 'real') return;
    for (const l of this.leaves()) if (l.mark && !l.hidden && l.part.indices.length) {
      const m = new THREE.Mesh(l.part.geometry, overlayMaterial(l.mark > 1 ? this.theme.accent : '#ffffff', l.mark > 1 ? 0.42 : 0.2, l.uncut));
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.matrix.copy(l.matrix);
      m.renderOrder = 4;
      this.glow.add(m);
    }
  }

  private capColor(m: THREE.MeshBasicMaterial) {
    const leaf = m.userData.leaf as Leaf;
    m.color.copy(leaf.color).lerp(new THREE.Color(this.theme.cap).convertLinearToSRGB(), 0.45);
  }

  /** The lasso: 1 waits for the first corner, 2 is being drawn and holds the view still. */
  tracing: 0 | 1 | 2 = 0;

  /** The surface inside a polygon on the screen; `through`: also what is hidden */
  async region(polygon: [number, number][], through: boolean): Promise<Map<Leaf, { of: number[]; at: number[] }>> {
    const leaves = this.leaves().filter((l) => !l.hidden && l.part.indices.length), clip = this.clip;
    const opaque = through || this.mode === 'xray' || this.mode === 'wire' ? [] : leaves.filter((l) => l.opacity >= 0.99 && !isClear(l.look));
    // Unlike a timer this does not wait in the background either.
    const { port1, port2 } = new MessageChannel(), pause = () => new Promise((r) => { port1.onmessage = r; port2.postMessage(0); });
    while (opaque.some((l) => !l.part.bvh)) await new Promise((r) => setTimeout(r, 30));
    this.rig.camera.updateMatrixWorld();
    // The view may move on while the work is being done.
    const camera = this.rig.camera.clone(), caster = new THREE.Raycaster(), { width, height } = this;
    const ray = (x: number, y: number) => { caster.setFromCamera(new THREE.Vector2((x / width) * 2 - 1, 1 - (y / height) * 2), camera); return caster.ray.clone(); };
    const run = enclosed(leaves, polygon, { camera, width, height, ray, clip, opaque }, through);
    for (;;) {
      const { done, value } = run.next();
      if (done) { port1.close(); return value; }
      await pause();
    }
  }

  // -------------------------------------------------------------- decals

  /** `active` can be dragged. */
  setDecals(list: Decal[], active: string | null) {
    this.movable = active;
    this.decals.set(list, this.models);
    this.decals.refresh(this.mode);
    this.invalidate();
  }

  /** How a decal lies upright at this place, and the width that suits the face. */
  placing(p: Pick, d: Decal): { up: Vec3; width: number } | null {
    const leaf = this.models.get(p.doc)?.byNode.get(p.node);
    if (!leaf || !p.normal) return null;
    const n = new THREE.Vector3(...p.normal), top = new THREE.Vector3(0, 1, 0).applyQuaternion(this.rig.rotation);
    const axes = [0, 1, 2].flatMap((i) => [1, -1].map((s) => new THREE.Vector3().setComponent(i, s).projectOnPlane(n))).filter((a) => a.length() > 0.7).map((a) => a.normalize());
    const v = axes.reduce((b, a) => (a.dot(top) > b.dot(top) + 1e-6 ? a : b), axes[0] ?? top.clone().projectOnPlane(n).normalize()), u = v.clone().cross(n);
    const { part } = leaf, q = new THREE.Vector3(), range = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = part.faceStart[p.index] * 3; i < part.faceStart[p.index + 1] * 3; i++) {
      q.fromArray(part.positions, part.indices[i] * 3).applyMatrix4(leaf.matrix);
      const [a, b] = [q.dot(u), q.dot(v)];
      range[0] = Math.min(range[0], a); range[1] = Math.max(range[1], a); range[2] = Math.min(range[2], b); range[3] = Math.max(range[3], b);
    }
    // Faces of meshes may be tiny: the part decides, too.
    const aspect = this.decals.aspect(d), least = leaf.box.getSize(new THREE.Vector3()).length() * 0.04;
    return { up: v.toArray(), width: Number(Math.max(least, Math.min((range[1] - range[0]) * 0.6, (range[3] - range[2]) * 0.5 * aspect)).toPrecision(2)) };
  }
  decalAspect = (d: Decal) => this.decals.aspect(d);
  /** Size of the part a decal is on */
  extentOf = (d: Decal) => (d.pick && this.models.get(d.pick.doc)?.byNode.get(d.pick.node)?.box.getSize(new THREE.Vector3()).length()) || 100;

  private updateBounds(live = false) {
    this.snapsStale = true;
    const box = this.box(this.leaves());
    if (!box.isEmpty()) box.getBoundingSphere(this.sphere);
    if (this.theme) this.buildSystem(box);
    if (!live) this.placeRoom();
    this.studio.outdated(live);
  }

  private frame = FILE;
  /** Turns what is meant for the axes of the file to those of the user's coordinate system. */
  private get toFrame(): THREE.Quaternion {
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(...(this.frame.axes.map((a) => new THREE.Vector3(...a)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])));
  }
  /** Orientation for a standard view */
  facing(name: StandardView): THREE.Quaternion {
    return this.toFrame.multiply(VIEWS[name]);
  }

  /** Coordinate system for all coordinates, drawn at its origin inside the model. */
  setSystem(on: boolean, frame: Frame) {
    if (on === this.systemOn && frame === this.frame) return;
    this.systemOn = on;
    this.frame = frame;
    this.updateBounds();
    this.invalidate();
  }

  private buildSystem(box: THREE.Box3) {
    clear(this.system);
    this.extent.copy(this.sphere);
    if (!this.systemOn || box.isEmpty()) return;
    const size = this.sphere.radius;
    const { origin, axes } = this.frame, corners = Array.from({ length: 8 }, (_, i): Vec3 => [i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z]);
    for (const [unit, color, name] of AXES) {
      const dir = axes[unit.indexOf(1)], reach = corners.map((c) => dot(sub(c, origin), dir));
      // Beyond the model on the positive side, and through it on the other.
      const to = Math.max(...reach, 0) + size * 0.25, from = Math.min(...reach, 0);
      const at = (v: number) => add(origin, dir, v);
      const plus = this.fatLine([[at(0), at(to)]], color, 2.5, false), minus = from < 0 && this.fatLine([[at(from), at(0)]], color, 1, false);
      if (plus) this.system.add(plus);
      if (minus) this.system.add(minus);
      const s = letter(name, color);
      s.position.set(...at(to + size * 0.06));
      this.system.add(s);
      this.extent.expandByPoint(s.position).expandByPoint(new THREE.Vector3(...at(from)));
    }
    this.system.add(this.dots([origin], this.theme.pick, 9));
  }

  box(leaves: Leaf[]): THREE.Box3 {
    return leaves.reduce((b, l) => b.union(l.box), new THREE.Box3());
  }

  // -------------------------------------------------------------- camera

  fit(nodes?: ReadonlySet<string>, rotation = this.rig.rotation) {
    const to = this.framing(rotation, this.width / this.height, nodes);
    if (!to) return;
    this.rig.animateTo(to);
    this.invalidate();
  }

  /** Position that shows the visible parts, or some of them, as large as possible. */
  private framing(rotation: THREE.Quaternion, aspect: number, nodes?: ReadonlySet<string>, margin = this.rig.perspective ? 1.42 : 1.28): Pose | null {
    const all = this.leaves().filter((l) => !l.hidden);
    const some = nodes?.size ? all.filter((l) => nodes.has(keyOf(l))) : all;
    const box = this.box(some.length ? some : all);
    if (box.isEmpty()) return null;
    // Tight fit of the box corners in view space.
    const inv = rotation.clone().invert(), view = new THREE.Box3(), c = box.getCenter(new THREE.Vector3());
    for (let i = 0; i < 8; i++)
      view.expandByPoint(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c).applyQuaternion(inv));
    const s = view.getSize(new THREE.Vector3());
    const height = Math.max(s.y, s.x / aspect, s.length() * 0.02, 1e-3) * margin;
    return { target: c.clone().add(view.getCenter(new THREE.Vector3()).applyQuaternion(rotation)), rotation: rotation.clone(), height };
  }

  view(name: StandardView) {
    this.fit(undefined, this.facing(name));
  }

  /** Straightens the current view to the nearest axes of the coordinate system. */
  straighten() {
    const q = this.toFrame, back = q.clone().invert();
    const nearest = (v: THREE.Vector3, not?: THREE.Vector3) => {
      const a = v.toArray().map((x, i) => (not?.getComponent(i) ? 0 : x));
      const i = a.reduce((b, x, k) => (Math.abs(x) > Math.abs(a[b]) + 1e-6 ? k : b), not?.getComponent(0) ? 1 : 0);
      return new THREE.Vector3().setComponent(i, a[i] < 0 ? -1 : 1);
    };
    const dir = nearest(this.rig.direction.applyQuaternion(back)), up = nearest(new THREE.Vector3(0, 1, 0).applyQuaternion(this.rig.rotation).applyQuaternion(back), dir);
    this.fit(undefined, lookAlong(dir.applyQuaternion(q), up.applyQuaternion(q)));
  }

  /** Looks perpendicularly onto a face. */
  face(normal: Vec3) {
    this.fit(undefined, lookAlong(new THREE.Vector3(...normal).negate(), new THREE.Vector3(...this.frame.axes[Math.abs(dot(normal, this.frame.axes[2])) > 0.999 ? 1 : 2])));
  }

  /** Turns the view as little as possible to bring `dir` onto a screen axis. */
  level(dir: Vec3, axis: 'x' | 'y') {
    const seen = new THREE.Vector3(...dir).normalize().applyQuaternion(this.rig.rotation.clone().invert());
    const to = axis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    if (seen.dot(to) < 0) to.negate();
    this.fit(undefined, this.rig.rotation.clone().multiply(new THREE.Quaternion().setFromUnitVectors(seen, to).invert()).normalize());
  }

  /** Position, orientation and zoom, to return to later. */
  pose(): Pose {
    return this.rig.pose();
  }
  goTo({ target, rotation, height }: Pose) {
    this.rig.animateTo({ target: target.clone(), rotation: rotation.clone(), height });
    this.invalidate();
  }

  /** Turns the view about a screen axis. */
  turn(axis: 'x' | 'y' | 'z', degrees: number) {
    const a = new THREE.Vector3(Number(axis === 'x'), Number(axis === 'y'), Number(axis === 'z'));
    this.fit(undefined, this.rig.rotation.clone().multiply(new THREE.Quaternion().setFromAxisAngle(a, THREE.MathUtils.degToRad(degrees))).normalize());
  }

  setPerspective(on: boolean) {
    if (on === this.rig.perspective) return;
    this.rig.perspective = on;
    this.invalidate();
  }

  setTheme(t: Theme) {
    this.theme = t;
    const srgb = (c: string) => new THREE.Color(c).convertLinearToSRGB();
    shared.uEdge.value.copy(srgb(t.edge));
    shared.uCap.value.copy(srgb(t.cap));
    shared.uSelect.value.copy(srgb(t.accent));
    this.canvas.style.background = t.radial ? `radial-gradient(75% 85% at 50% 45%, ${t.top}, ${t.bottom})` : `linear-gradient(${t.top}, ${t.bottom})`;
    this.updateBounds();
    this.invalidate();
  }

  project(p: Vec3): { x: number; y: number; behind: boolean } {
    const v = new THREE.Vector3(...p).project(this.rig.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height, behind: v.z > 1 || v.z < -1 };
  }

  /** Middle of everything shown */
  get center(): Vec3 { return this.sphere.center.toArray(); }
  /** Size on the screen */
  get canvasSize() { return { width: this.width, height: this.height }; }
  /** Point of a plane at this place of the screen */
  onPlane(x: number, y: number, on: Vec3, normal: Vec3): Vec3 | null {
    const n = new THREE.Vector3(...normal).normalize(), ray = this.picker.ray(x, y), d = ray.direction.dot(n);
    return Math.abs(d) < 1e-3 ? null : ray.at(n.dot(new THREE.Vector3(...on).sub(ray.origin)) / d, new THREE.Vector3()).toArray();
  }
  /** Size of a pixel at a point of the model */
  pixelAt = (p: Vec3) => this.picker.pixel(new THREE.Vector3(...p));
  /** Direction from a point of the model to the viewer */
  toEye(p: Vec3): Vec3 {
    const c = this.rig.camera;
    return (c instanceof THREE.OrthographicCamera ? this.rig.direction.negate() : c.position.clone().sub(new THREE.Vector3(...p)).normalize()).toArray();
  }

  private resize() {
    if (this.recording) return;
    const r = this.canvas.parentElement!.getBoundingClientRect();
    this.width = Math.max(1, r.width);
    this.height = Math.max(1, r.height);
    this.renderer.setSize(this.width, this.height, false);
    // At once: resizing has cleared the canvas.
    if (this.theme) this.render();
  }

  render() {
    this.dirty = false;
    const aspect = this.width / this.height, extent = this.room.on ? this.room.extent : this.extent, closest = this.room.on ? 0.02 : undefined;
    this.rig.update(aspect, extent, closest);
    const pixel = (p: THREE.Vector3) => this.picker.pixel(p);
    this.walls.scale(pixel);
    const camera = this.rig.camera, ahead = camera.getWorldDirection(new THREE.Vector3()).negate();
    const eye = (p: THREE.Vector3) => (camera instanceof THREE.OrthographicCamera ? ahead : camera.position.clone().sub(p));
    if (this.dimensions.length) this.events.arrange();
    for (const d of this.dimensions) d.update(pixel, eye);
    // Texts may have been dragged far away from the model.
    const all = extent.clone(), p = new THREE.Vector3();
    for (const d of this.dimensions) if (d instanceof Callout) for (const e of d.ends) all.expandByPoint(p.set(...e));
    if (all.radius > extent.radius) this.rig.update(aspect, all, closest);
    this.updateSnaps();
    this.updateHatch();
    this.mover.scale(pixel(this.mover.center), eye(this.mover.center));
    for (const o of this.system.children) if (o instanceof THREE.Sprite) o.scale.setScalar(pixel(o.position) * 24);
    if (this.mode === 'real') this.renderReal();
    else {
      if (this.room.mesh.visible && this.studio.shade(this.shot)) this.dirty = true;
      this.renderer.clear();
      this.renderer.render(this.world, camera);
    }
    this.stale = false;
    this.renderAids();
    if (!this.recording) this.events.frame();
  }

  /** What always lies in front of the model */
  private renderAids() {
    const r = this.renderer;
    if (!this.show) {
      r.clearDepth();
      r.render(this.overlay, this.rig.camera);
    }
    if (this.recording || this.show) return;
    // Orientation triad in the lower left corner
    const s = 92;
    r.setViewport(8, 8, s, s);
    r.clearDepth();
    this.axes.camera.quaternion.copy(this.toFrame.invert().multiply(this.rig.rotation));
    this.axes.camera.position.set(0, 0, 5).applyQuaternion(this.axes.camera.quaternion);
    r.render(this.axes.scene, this.axes.camera);
    r.setViewport(0, 0, this.width, this.height);
  }

  private get shot(): Shot {
    return { scene: this.world, camera: this.rig.camera, models: [...this.models.values()], bounds: this.sphere, height: this.rig.height, room: this.room.on ? this.room : null };
  }

  /** Drawings per picture for photos and videos */
  private passes = 48;
  private steady = false;

  private renderReal() {
    const groups = [this.capGroup, this.rest, this.marks, this.walls.planes, this.picks, this.hoverGroup, this.snaps, this.glow], seen = groups.map((g) => g.visible);
    if (this.stale) {
      groups.forEach((g) => { g.visible = false; });
      this.studio.reset();
      if (this.recording) for (let i = 0; i < this.passes; i++) this.studio.refine(this.shot, false, this.steady);
      else this.studio.sketch(this.shot);
      groups.forEach((g, i) => { g.visible = seen[i]; });
    }
    this.finishReal();
  }

  /** One more drawing for the resting view */
  private improve() {
    const groups = [this.capGroup, this.rest, this.marks, this.walls.planes, this.picks, this.hoverGroup, this.snaps, this.glow], seen = groups.map((g) => g.visible);
    groups.forEach((g) => { g.visible = false; });
    this.studio.refine(this.shot, true);
    groups.forEach((g, i) => { g.visible = seen[i]; });
    this.finishReal();
    this.renderAids();
  }

  /** Brings the picture to the screen and adds what is drawn flat: cuts, marks, highlights. */
  private finishReal() {
    const r = this.renderer, c = this.rig.camera, flat = [this.capGroup, this.rest, ...(this.show ? [] : [this.marks, this.walls.planes, this.picks, this.hoverGroup, this.snaps, this.glow])];
    r.clear();
    this.studio.develop();
    if (!flat.some((g) => g.visible && g.children.length)) return;
    const { mesh } = this.room, room = mesh.visible;
    mesh.visible = false;
    const models = [...this.models.values()], groups = [this.marks, this.walls.planes, this.picks, this.hoverGroup, this.snaps, this.glow], seen = groups.map((g) => g.visible), cap = this.capGroup.visible, rest = this.rest.visible;
    // First the depth of the model alone, then the rest without the model
    models.forEach((m) => m.onlyDepth(true));
    for (const g of [...groups, this.capGroup, this.rest]) g.visible = false;
    r.render(this.world, c);
    models.forEach((m) => { m.onlyDepth(false); m.group.visible = false; });
    groups.forEach((g, i) => { g.visible = seen[i] && !this.show; });
    this.capGroup.visible = cap;
    this.rest.visible = rest;
    r.render(this.world, c);
    groups.forEach((g, i) => { g.visible = seen[i]; });
    models.forEach((m) => { m.group.visible = true; });
    mesh.visible = room;
  }

  /** Hides what only serves working with the model, and draws at another resolution, until the returned function is called. */
  private stage(ratio: number, drawings: boolean): () => void {
    const old = this.renderer.getPixelRatio();
    const mover = this.mover.group.visible, groups = [this.walls.planes, this.walls.handles, this.trial, this.picks, this.hoverGroup, this.snaps, this.glow, this.mover.group, ...(drawings ? [] : [this.drawings])];
    const marks = this.leaves().map((l) => [l, l.mark] as const);
    groups.forEach((g) => { g.visible = false; });
    marks.forEach(([l]) => { l.mark = 0; });
    this.models.forEach((m) => m.refresh());
    this.recording = this.stale = true;
    this.renderer.setPixelRatio(ratio);
    return () => {
      groups.forEach((g) => { g.visible = true; });
      this.mover.group.visible = mover;
      marks.forEach(([l, m]) => { l.mark = m; });
      this.models.forEach((m) => m.refresh());
      this.recording = false;
      this.stale = true;
      this.renderer.setPixelRatio(old);
      this.resize();
    };
  }

  private background(ctx: CanvasRenderingContext2D) {
    const { width: w, height: h } = ctx.canvas, { radial } = this.theme;
    const g = radial ? ctx.createRadialGradient(0, 0, 0, 0, 0, 1) : ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, this.theme.top);
    g.addColorStop(1, this.theme.bottom);
    ctx.save();
    ctx.fillStyle = g;
    if (radial) {
      ctx.translate(w / 2, h * 0.45);
      ctx.scale(w * 0.75, h * 0.85);
      ctx.fillRect(-1, -1, 2, 2);
    } else ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  /** The current view at high resolution; `clear` leaves the background transparent. */
  photo(clear: boolean, drawings: boolean, labels: (ctx: CanvasRenderingContext2D, scale: number) => void): HTMLCanvasElement {
    const limit = Math.min(4096, this.renderer.capabilities.maxTextureSize);
    const end = this.stage(Math.min(Math.max(2, 2400 / Math.max(this.width, this.height)), limit / Math.max(this.width, this.height)), drawings);
    if (clear) this.room.mesh.visible = false;
    // In large pictures the edges of the single shadows would be seen.
    this.passes = this.leaves().reduce((n, l) => n + l.part.indices.length, 0) > 1e6 ? 96 : 256;
    try {
      this.render();
      const out = document.createElement('canvas');
      out.width = this.canvas.width;
      out.height = this.canvas.height;
      const ctx = out.getContext('2d')!;
      if (!clear) this.background(ctx);
      ctx.drawImage(this.canvas, 0, 0);
      if (drawings) labels(ctx, out.width / this.width);
      return out;
    } finally {
      this.passes = 48;
      this.room.mesh.visible = this.room.on;
      end();
    }
  }

  /** Where the camera is for videos. `aspect`: width by height of the picture. */
  private paths(aspect: number) {
    const pose = this.rig.pose(), axis = this.upright(), leaves = this.leaves().filter((l) => !l.hidden), center = this.box(leaves).getCenter(new THREE.Vector3());
    const about = (turn: number) => new THREE.Quaternion().setFromAxisAngle(axis, -turn * 2 * Math.PI);
    // One distance and height for the whole turn, so that nothing leaves the picture and nothing jumps.
    const corners = leaves.flatMap(({ box: { min, max } }) => Array.from({ length: 8 }, (_, k) => new THREE.Vector3(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, k & 4 ? max.z : min.z).sub(center)));
    let side = 0, low = Infinity, high = -Infinity;
    const p = new THREE.Vector3();
    for (let n = 0; n < 72; n++) {
      const inverse = about(n / 72).multiply(pose.rotation).normalize().invert();
      for (const c of corners) {
        p.copy(c).applyQuaternion(inverse);
        side = Math.max(side, Math.abs(p.x));
        low = Math.min(low, p.y);
        high = Math.max(high, p.y);
      }
    }
    const margin = this.rig.perspective ? 1.35 : 1.14, all = Math.max(high - low, (2 * side) / aspect, 1e-3) * margin;
    const whole = { target: center.clone().add(new THREE.Vector3(0, (high + low) / 2, 0).applyQuaternion(pose.rotation)), rotation: pose.rotation, height: all };
    // As much as can be seen now; beside the part nothing is needed, whatever the shape of the window.
    const view = { ...pose, height: Math.max(pose.height, Math.min((pose.height * this.width) / this.height, 2 * side * margin) / aspect) };
    /** The same view after a part of a turn */
    const turned = (from: Pose, turn: number): Pose => { const q = about(turn); return { target: from.target.clone().sub(center).applyQuaternion(q).add(center), rotation: q.multiply(from.rotation).normalize(), height: from.height }; };
    return { whole, view, turned };
  }

  /** Turns the model once about its own axis that points up most, beginning with the present view; `whole`: with all of it in the picture. */
  turntable(width: number, height: number, ratio: number, { drawings, whole }: { drawings: boolean; whole: boolean }) {
    const paths = this.paths(width / height), from = whole ? paths.whole : paths.view;
    return this.film(width, height, ratio, drawings, (turn) => paths.turned(from, turn));
  }

  /** From one place to the next; `way` 0 is the view as it is, 1 the first place, and after the last one all of it again. `follow`: turns to the orientation each was seen in, or to the side it is on; `zoom`: goes close to it. */
  tour(width: number, height: number, ratio: number, places: { seen?: number[]; side?: Vec3; at: Vec3[]; pick?: Pick }[], { camera, zoom }: { camera: 'still' | 'turn' | 'follow'; zoom: boolean }) {
    const aspect = width / height, { view, whole, turned } = this.paths(aspect);
    if (camera === 'turn' || (camera === 'still' && !zoom)) return this.film(width, height, ratio, true, (turn) => turned(turn ? whole : view, turn));
    const all = (q: THREE.Quaternion) => this.framing(q, aspect, undefined, this.rig.perspective ? 1.24 : 1.12) ?? view;
    const overview = all(view.rotation), first = camera === 'still' && view.height < overview.height ? view : overview, poses = [first];
    for (const place of places) {
      const { seen, side } = place, last = poses[poses.length - 1];
      // Without a view of its own: turned about until its side faces the viewer
      const out = side && new THREE.Vector3(...side), facing = (p: Pose) => (out ? out.dot(new THREE.Vector3(0, 0, 1).applyQuaternion(p.rotation)) : 0);
      const q = camera === 'still' ? view.rotation : seen ? new THREE.Quaternion().fromArray(seen) : facing(last) > 0.35 || !out ? last.rotation : Array.from({ length: 8 }, (_, i) => turned(first, i / 8)).reduce((a, b) => (facing(b) > facing(a) + 1e-3 ? b : a)).rotation;
      poses.push(zoom ? this.closeUp(q, aspect, place, all(q)) : all(q));
    }
    poses.push(overview);
    return this.film(width, height, ratio, true, (way) => {
      const i = Math.max(0, Math.min(Math.floor(way), poses.length - 2)), a = poses[i], b = poses[i + 1], t = way - i;
      const { share, height } = flight(a.height, b.height, a.target.distanceTo(b.target), t);
      return { target: a.target.clone().lerp(b.target, share), rotation: a.rotation.clone().slerp(b.rotation, t), height };
    });
  }

  /** Close to a place, but with enough around it to see where it is; never further away than `all`. */
  private closeUp(rotation: THREE.Quaternion, aspect: number, { at, pick }: { at: Vec3[]; pick?: Pick }, all: Pose): Pose {
    const inverse = rotation.clone().invert(), box = new THREE.Box3(), p = new THREE.Vector3();
    const add = (v: THREE.Vector3) => box.expandByPoint(v.applyQuaternion(inverse));
    for (const x of at) add(p.set(...x));
    const leaf = pick && this.models.get(pick.doc)?.byNode.get(pick.node);
    if (leaf && pick.kind === 'face') for (let i = leaf.part.faceStart[pick.index] * 3; i < leaf.part.faceStart[pick.index + 1] * 3; i++) add(p.fromArray(leaf.part.positions, leaf.part.indices[i] * 3).applyMatrix4(leaf.matrix));
    if (leaf && pick.kind === 'edge') for (let i = leaf.part.edgeStart[pick.index]; i < leaf.part.edgeStart[pick.index + 1]; i++) add(p.fromArray(leaf.part.edgePoints, i * 3).applyMatrix4(leaf.matrix));
    const s = box.getSize(new THREE.Vector3()), size = Math.max(s.y, s.x / aspect);
    const height = size > 1e-6 * all.height ? Math.max(1.7 * size, 0.9 * Math.sqrt(size * all.height)) : 0.5 * all.height;
    return height < all.height ? { target: box.getCenter(new THREE.Vector3()).applyQuaternion(rotation), rotation: rotation.clone(), height } : all;
  }

  /** Draws into videos. `frame` draws the camera at a point of its path, tilted a little by `sway`; `end` restores the view. */
  private film(width: number, height: number, ratio: number, drawings: boolean, path: (at: number) => Pose): { frame(at: number, ctx: CanvasRenderingContext2D, sway?: [number, number]): void; end(): void } {
    const pose = this.rig.pose(), system = this.system.visible;
    const done = this.stage(ratio, drawings);
    // Shadows that stay with the parts, or they would flicker
    this.passes = 12;
    this.steady = true;
    this.picks.visible = drawings;
    this.system.visible = false;
    this.width = width / ratio;
    this.height = height / ratio;
    this.renderer.setSize(this.width, this.height, false);
    const go = (p: Pose) => {
      this.rig.rotation.copy(p.rotation);
      this.rig.target.copy(p.target);
      this.rig.height = p.height;
    };
    return {
      frame: (at, ctx, sway) => {
        const p = path(at);
        go(sway ? { ...p, rotation: p.rotation.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(sway[1], sway[0], 0))) } : p);
        this.stale = true;
        this.render();
        this.background(ctx);
        ctx.drawImage(this.canvas, 0, 0, width, height);
      },
      end: () => {
        go(pose);
        this.system.visible = system;
        this.passes = 48;
        this.steady = false;
        done();
      },
    };
  }

  /** The visible parts from any side, for the data sheet; plain shading with edges if `technical`. `at` finds points of the model in the picture. */
  picture(width: number, height: number, { rotation = this.rig.rotation, technical = false, margin = 1.1, white = true }: { rotation?: THREE.Quaternion; technical?: boolean; margin?: number; white?: boolean }): { canvas: HTMLCanvasElement; at(p: Vec3): [number, number]; box: THREE.Box3 } | null {
    const old = this.rig.pose(), perspective = this.rig.perspective, mode = this.mode, view = [this.width, this.height], system = this.system.visible;
    if (technical) this.rig.perspective = false;
    const pose = this.framing(rotation.clone(), width / height, undefined, this.rig.perspective ? margin * 1.12 : margin);
    if (!pose) { this.rig.perspective = perspective; return null; }
    const show = (m: DisplayMode) => { this.mode = m; this.models.forEach((x) => x.setMode(m)); this.decals.refresh(m); };
    const end = this.stage(1, false);
    try {
      if (technical) { show('edges'); this.room.mesh.visible = false; }
      this.system.visible = false;
      [this.width, this.height] = [width, height];
      this.renderer.setSize(width, height, false);
      this.rig.rotation.copy(pose.rotation);
      this.rig.target.copy(pose.target);
      this.rig.height = pose.height;
      this.render();
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      if (white) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); } else this.background(ctx);
      ctx.drawImage(this.canvas, 0, 0, width, height);
      const m = new THREE.Matrix4().multiplyMatrices(this.rig.camera.projectionMatrix, this.rig.camera.matrixWorldInverse);
      return { canvas, box: this.box(this.leaves().filter((l) => !l.hidden)), at: (p) => { const v = new THREE.Vector3(...p).applyMatrix4(m); return [((v.x + 1) / 2) * width, ((1 - v.y) / 2) * height]; } };
    } finally {
      this.rig.perspective = perspective;
      this.rig.rotation.copy(old.rotation);
      this.rig.target.copy(old.target);
      this.rig.height = old.height;
      this.system.visible = system;
      [this.width, this.height] = view;
      if (technical) { show(mode); this.room.mesh.visible = this.room.on; }
      end();
    }
  }

  /** Small pictures of all materials and structures (`/id`), on a ball. */
  samples(color: string): Record<string, string> {
    const size = 112, target = new THREE.WebGLRenderTarget(size, size), studio = new Studio(this.renderer), before = Object.values(light).map((u) => (typeof u.value === 'object' && u.value && 'clone' in u.value && !(u.value instanceof THREE.Texture) ? u.value.clone() : u.value));
    const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1.06, 1.06, 1.06, -1.06, 0.1, 10), out: Record<string, string> = {}, clip = shared.uClip.value;
    camera.position.z = 5;
    camera.updateMatrixWorld();
    const ball = new THREE.SphereGeometry(1, 64, 48).rotateX(0.35), mesh = new THREE.Mesh(ball, surfaceMaterial(null)), m = mesh.material;
    setReal(m, true);
    scene.add(mesh);
    const c = document.createElement('canvas'), x = c.getContext('2d')!, pixels = new Uint8Array(size * size * 4);
    c.width = c.height = size;
    shared.uClip.value = 0;
    studio.setLight('studio', 0);
    for (const id of [...LOOKS.map((l) => l.id), ...STRUCTURES.map((t) => `/${t.id}`)]) {
      const l = lookOf(id);
      m.uniforms.uOwn.value.set(...new THREE.Color(l.color ?? (id.startsWith('/') ? '#aeb5bb' : color)).convertLinearToSRGB().toArray(), flags(0, true, false, lookNumber(id), 1));
      m.transparent = l.pattern === 'glass';
      studio.ball({ scene, camera, models: [], bounds: new THREE.Sphere(new THREE.Vector3(), 1), height: 2.12 }, target);
      this.renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
      const image = x.createImageData(size, size);
      for (let row = 0; row < size; row++) image.data.set(pixels.subarray((size - 1 - row) * size * 4, (size - row) * size * 4), row * size * 4);
      for (let k = 0; k < image.data.length; k += 4) { const a = image.data[k + 3]; if (a) for (let j = 0; j < 3; j++) image.data[k + j] = Math.min(255, (image.data[k + j] * 255) / a); }
      x.putImageData(image, 0, 0);
      out[id] = c.toDataURL('image/png');
    }
    Object.values(light).forEach((u, i) => { u.value = before[i] as never; });
    shared.uClip.value = clip;
    studio.dispose();
    target.dispose();
    ball.dispose();
    m.dispose();
    this.invalidate();
    return out;
  }

  // ------------------------------------------------------------- section

  /** Planes to choose and drag; none hides them. */
  setWalls(walls: Wall[]) {
    this.walls.set(walls, this.box(this.leaves().filter((l) => !l.hidden)));
    this.invalidate();
  }

  /** Whether the section cuts this point of a part away. */
  cutAway({ point: p, doc, node }: Pick): boolean {
    const c = this.clip;
    return !!c && !this.models.get(doc)?.byNode.get(node)?.uncut && (c.only || c.normal.dot(new THREE.Vector3(...p)) > c.offset + 1e-6 * (1 + Math.abs(c.offset)));
  }

  setSection(clip: { normal: Vec3; offset: number; only: boolean } | null, { hatch: lines = true, rest = false } = {}) {
    if (clip || this.clip) this.studio.outdated(true);
    this.clip = clip && { ...clip, normal: new THREE.Vector3(...clip.normal).normalize() };
    shared.uClip.value = this.clip ? (this.clip.only ? 2 : 1) : 0;
    if (this.clip) shared.uPlane.value.set(...this.clip.normal.toArray(), this.clip.offset);
    hatch.uHatch.value = lines ? 1 : 0;
    this.buildRest(!!clip && rest);
    this.setCaps(null);
  }

  private buildRest(on: boolean) {
    const leaves = on ? this.leaves().filter((l) => !l.hidden && !l.uncut && l.part.indices.length) : [], of = leaves.map((l) => `${keyOf(l)}${l.color.getHexString()}`).join();
    if (of !== this.restOf) {
      clear(this.rest, true);
      this.restOf = of;
      const edge = shared.uEdge.value;
      for (const l of leaves) {
        const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(l.part.edgeSegments(), 3)), restMaterial(edge, 0.3, true));
        for (const o of [new THREE.Mesh(l.part.geometry, restMaterial(l.color.clone(), 0.07, false)), lines]) {
          o.frustumCulled = false;
          o.matrixAutoUpdate = false;
          o.renderOrder = 2;
          o.userData.leaf = l;
          this.rest.add(o);
        }
      }
    }
    // They may have been moved.
    for (const o of this.rest.children) o.matrix.copy((o.userData.leaf as Leaf).matrix);
  }

  /** The hatching belongs to the cut surface and turns with it; its lines keep about the same distance on the screen. */
  private updateHatch() {
    if (!this.clip) return;
    const n = this.clip.normal, side = new THREE.Vector3(0, 0, 1).cross(n);
    if (side.length() < 0.1) side.set(1, 0, 0);
    const u = side.normalize(), v = n.clone().cross(u), k = Math.SQRT1_2 / 2 ** Math.round(Math.log2(this.picker.pixel(this.sphere.center) * 9));
    hatch.uFirst.value.copy(u).add(v).multiplyScalar(k);
    hatch.uSecond.value.copy(u).sub(v).multiplyScalar(k);
  }

  setCaps(data: Container | null) {
    shared.uFill.value = this.clip && !data ? 1 : 0;
    clear(this.capGroup);
    this.cap = null;
    if (data && data.get('indices').length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(data.get<Float32Array>('cap'), 3));
      g.setIndex(new THREE.BufferAttribute(data.get<Uint32Array>('indices'), 1));
      const ranges = (data.meta.parts as (NodeRef & { index: [number, number] })[])
        .map((p) => ({ leaf: this.models.get(p.doc)?.byNode.get(p.node), first: p.index[0], count: p.index[1] }))
        .filter((r): r is { leaf: Leaf; first: number; count: number } => !!r.leaf);
      const materials = ranges.map((r, i) => {
        g.addGroup(r.first, r.count, i);
        const m = capMaterial(i % 2 === 1);
        m.userData.leaf = r.leaf;
        this.capColor(m);
        return m;
      });
      this.capGroup.add(new THREE.Mesh(g, materials));
      const lines = data.get<Float32Array>('lines'), starts = data.get<Uint32Array>('line_start');
      const contours: Vec3[][] = [];
      for (let l = 0; l + 1 < starts.length; l++) contours.push(Array.from({ length: starts[l + 1] - starts[l] }, (_, i) => Array.from(lines.subarray((starts[l] + i) * 3, (starts[l] + i) * 3 + 3)) as Vec3));
      const line = this.fatLine(contours, '#e0392d', 2, true);
      if (line) this.capGroup.add(line);
      this.cap = { bvh: new MeshBVH(g, { indirect: true } as never), ranges, corners: lines };
    }
    this.invalidate();
  }

  private hitCap(ray: THREE.Ray, tolerance: number): CapHit | null {
    if (!this.cap || !this.clip) return null;
    const h = this.cap.bvh.raycastFirst(ray, THREE.DoubleSide);
    if (!h || h.faceIndex == null) return null;
    const range = this.cap.ranges.find((r) => h.faceIndex! * 3 >= r.first && h.faceIndex! * 3 < r.first + r.count);
    if (!range) return null;
    const c = this.cap.corners, q = new THREE.Vector3();
    let best = tolerance, corner: THREE.Vector3 | null = null;
    for (let i = 0; i < c.length; i += 3) {
      const d = q.set(c[i], c[i + 1], c[i + 2]).distanceTo(h.point);
      if (d < best) { best = d; corner = q.clone(); }
    }
    return { point: h.point.clone(), leaf: range.leaf, corner };
  }

  // ---------------------------------------------------------- highlights

  /** Elements being picked, or, more subtly, those of the active measurement. */
  showPicks(picks: Pick[], strong: boolean) {
    clear(this.picks);
    for (const p of picks) {
      if (strong && (p.kind === 'point' || p.kind === 'vertex')) this.picks.add(this.dots([p.point], CHOSEN, 10, true));
      else this.highlight(this.picks, p, this.theme.pick, strong ? 0.6 : 0.32);
    }
    this.touch();
  }

  /** Tagged faces. */
  showMarks(list: Tinted[]) {
    clear(this.marks);
    for (const { pick, color } of list) if (!this.models.get(pick.doc)?.byNode.get(pick.node)?.hidden) this.highlight(this.marks, pick, color, 0.75);
    this.touch();
  }

  private highlight(target: THREE.Group, p: Pick, color: string, opacity: number) {
    const leaf = this.models.get(p.doc)?.byNode.get(p.node);
    if (!leaf) return;
    const { part } = leaf;
    if (p.kind === 'face') {
      const g = new THREE.BufferGeometry();
      // Only the corners of this face: parts may be large and marks many.
      const index = part.indices.subarray(part.faceStart[p.index] * 3, part.faceStart[p.index + 1] * 3), corners = new Float32Array(index.length * 3);
      const from = part.positions;
      for (let i = 0, o = 0; i < index.length; i++) {
        const v = index[i] * 3;
        corners[o++] = from[v];
        corners[o++] = from[v + 1];
        corners[o++] = from[v + 2];
      }
      g.setAttribute('position', new THREE.BufferAttribute(corners, 3));
      const m = new THREE.Mesh(g, overlayMaterial(color, opacity, leaf.uncut));
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.matrix.copy(leaf.matrix);
      m.renderOrder = 5;
      target.add(m);
    } else if (p.kind === 'edge') {
      const pts: Vec3[] = [];
      for (let i = part.edgeStart[p.index]; i < part.edgeStart[p.index + 1]; i++)
        pts.push(new THREE.Vector3().fromArray(part.edgePoints, i * 3).applyMatrix4(leaf.matrix).toArray());
      const l = this.fatLine([pts], color, 4, false);
      if (l) target.add(l);
    } else {
      target.add(this.dots([p.point], color, target === this.hoverGroup ? 10 : 9, target === this.hoverGroup));
    }
  }

  draw(list: Drawing[]) {
    this.dimensions.forEach((d) => d.dispose());
    this.drawings.remove(...this.dimensions);
    this.dimensions.length = 0;
    clear(this.drawings);
    for (const d of list) {
      const color = d.active ? this.theme.pick : this.theme.measure, width = d.active ? 2.2 : 1.6;
      const dimension = (o: Dimension | Callout) => { this.dimensions.push(o); this.drawings.add(o); };
      if (d.what) dimension(new Callout(d.what, () => placeOf(d.id), color, d.active ? 1.8 : 1.3));
      if (d.arc) dimension(new Dimension(d.arc, color, width));
      const l = this.fatLine(d.lines, color, width, false);
      if (l) this.drawings.add(l);
      if (d.points.length) this.drawings.add(this.dots(d.points, color, 7));
      const guides = d.guides?.length ? this.fatLine(d.guides, color, 1, false) : null;
      if (guides) this.drawings.add(guides);
    }
    this.touch();
  }

  /** Line and points under the mouse before the click */
  showTrial(lines: Vec3[][], points: Vec3[]) {
    if (!lines.length && !points.length && !this.trial.children.length) return;
    clear(this.trial);
    const line = this.fatLine(lines, this.theme.pick, 1.6, false);
    if (line) this.trial.add(line);
    if (points.length) this.trial.add(this.dots(points, this.theme.pick, 8));
    this.touch();
  }

  /** Whether the points of the model are shown and can be caught */
  setSnaps(on: boolean) {
    if (on === this.picker.points) return;
    this.picker.points = on;
    this.snapsStale = true;
    this.touch();
  }

  private updateSnaps() {
    if (this.snapsStale) {
      this.snapsStale = false;
      clear(this.snaps);
      if (this.picker.points) for (const uncut of [false, true]) {
        const leaves = this.leaves().filter((l) => !l.hidden && l.uncut === uncut), total = leaves.reduce((n, l) => n + l.part.snaps.length, 0);
        if (!total) continue;
        const o = leaves[0].box.getCenter(new THREE.Vector3()), at = new Float32Array(total), p = new THREE.Vector3(), gaps = new Float32Array(total / 3);
        let i = 0;
        for (const { part } of leaves) { gaps.set(part.gaps(), i); i += part.snaps.length / 3; }
        i = 0;
        for (const { part: { snaps }, matrix } of leaves) for (let k = 0; k < snaps.length; k += 3, i += 3) p.fromArray(snaps, k).applyMatrix4(matrix).sub(o).toArray(at, i);
        const points = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(at, 3)).setAttribute('gap', new THREE.BufferAttribute(gaps, 1)), snapMaterial(this.theme.pick, uncut));
        points.position.copy(o);
        points.frustumCulled = false;
        points.renderOrder = 6;
        this.snaps.add(points);
      }
    }
    const c = this.rig.camera, ratio = this.renderer.getPixelRatio();
    for (const { material: { uniforms: u } } of this.snaps.children as THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>[]) {
      u.uSize.value = Math.round(4.2 * ratio);
      u.uNear.value = 3 * (c instanceof THREE.OrthographicCamera ? this.picker.pixel(this.sphere.center) : (2 * Math.tan(THREE.MathUtils.degToRad(c.fov / 2))) / this.height);
    }
  }

  private fatLine(lines: Vec3[][], color: string, width: number, depth: boolean): LineSegments2 | null {
    // Subtract a local origin: GPU precision is limited to 32 bit.
    const o = lines.find((l) => l.length)?.[0];
    if (!o) return null;
    const seg: number[] = [];
    for (const l of lines) for (let i = 0; i + 1 < l.length; i++) seg.push(...l[i].map((v, k) => v - o[k]), ...l[i + 1].map((v, k) => v - o[k]));
    if (!seg.length) return null;
    const m = new LineMaterial({ color: new THREE.Color(color).convertLinearToSRGB(), linewidth: width, depthTest: depth, transparent: true });
    const out = new LineSegments2(new LineSegmentsGeometry().setPositions(seg), m);
    out.position.set(...o);
    out.frustumCulled = false;
    out.renderOrder = 10;
    return out;
  }

  private dots(points: Vec3[], color: string, size: number, square = false): THREE.Points {
    const o = points[0];
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap((p) => p.map((v, k) => v - o[k])), 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ color: new THREE.Color(color).convertLinearToSRGB(), size, sizeAttenuation: false, depthTest: false, map: square ? tile() : disc(), transparent: true }));
    p.position.set(...o);
    p.frustumCulled = false;
    p.renderOrder = 11;
    return p;
  }

  // --------------------------------------------------------------- input

  private bindInput() {
    const el = this.canvas, o = { signal: this.abort.signal };
    let drag: { id: number; button: number; x: number; y: number; sx: number; sy: number; moved: boolean; pivot: THREE.Vector3 } | null = null;
    let pending: PointerEvent | null = null;
    let moving: { id: number; from: THREE.Vector3; center: THREE.Vector3; normal: THREE.Vector3 } | null = null;
    /** The active decal under the mouse */
    const decalAt = (x: number, y: number): Hit | null => {
      const hit = this.movable && !this.show ? this.picker.pick(x, y, 'face') : null;
      return hit && hit.pick.normal && this.decals.covers(this.movable!, hit.pick) ? hit : null;
    };
    let held: { id: number; grab: Grab; sx: number; sy: number; offset: number; moved: boolean } | null = null;
    const wallAt = (x: number, y: number) => {
      if (!this.wallsMovable || this.show) return null;
      const ray = this.picker.ray(x, y);
      return this.walls.at(x, y, ray, !!this.picker.surface(ray) || !!this.hitCap(ray, 0), (p) => this.project(p));
    };
    /** Shift of the held wall along its normal, following the mouse. */
    const shift = (x: number, y: number) => {
      const { point, wall } = held!.grab, n = new THREE.Vector3(...wall.normal).normalize(), from = this.picker.ray(held!.sx, held!.sy), to = this.picker.ray(x, y);
      const along = (r: THREE.Ray) => { const w = point.clone().sub(r.origin), b = n.dot(r.direction); return (b * r.direction.dot(w) - n.dot(w)) / (1 - b * b); };
      // Seen from the front, up means forwards.
      return Math.abs(n.dot(to.direction)) > 0.985 ? (held!.sy - y) * this.picker.pixel(point) : along(to) - along(from);
    };
    /** A part being moved: along one axis, or in the coordinate plane with this normal */
    let carried: { id: number; leaf: Leaf | null; axis: number; point: THREE.Vector3; normal: THREE.Vector3; sx: number; sy: number; step: number; moved: boolean; /** Turning: angle so far, last direction from the centre */ angle: number; last: THREE.Vector3 | null } | null = null;
    const moverAt = (x: number, y: number) => (this.movesParts && !this.show ? this.mover.at(x, y, (p) => this.project(p)) : -1);
    const carry = (e: PointerEvent): typeof carried => {
      const [x, y] = local(e), axis = moverAt(x, y), hit = axis < 0 ? this.picker.pick(x, y, 'face') : null;
      if (axis < 0 && !hit) return null;
      const point = hit ? new THREE.Vector3(...hit.pick.point) : this.mover.center.clone(), dir = this.rig.direction, up = this.upright();
      // Along the floor, unless it is seen from the side
      const facing = dir.toArray().reduce((b, v, i, a) => (Math.abs(v) > Math.abs(a[b]) + 1e-6 ? i : b), 0);
      const normal = Math.abs(dir.dot(up)) > 0.35 ? up : new THREE.Vector3().setComponent(facing, 1);
      // Round numbers, as fine as the mouse can go
      const step = Math.max(0.001, 10 ** Math.floor(Math.log10(this.picker.pixel(point) * 1.5)));
      return { id: e.pointerId, leaf: hit?.leaf ?? null, axis, point, normal, sx: x, sy: y, step, moved: false, angle: 0, last: null };
    };
    /** Turns about the axis of a ring, or with a part itself about the axis that points up. */
    const turnedBy = (x: number, y: number): Move | null => {
      const c = carried!, center = this.mover.center.clone(), n = c.axis >= 0 ? new THREE.Vector3().setComponent(c.axis, 1) : this.upright();
      const spot = (px: number, py: number) => this.picker.ray(px, py).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, center), new THREE.Vector3())?.sub(center) ?? null;
      if (c.axis < 0) c.angle = (x - c.sx) * 0.5;
      else if (Math.abs(this.picker.ray(c.sx, c.sy).direction.dot(n)) > 0.25) {
        const to = spot(x, y);
        c.last ??= spot(c.sx, c.sy);
        if (!to || !c.last) return null;
        c.angle += THREE.MathUtils.radToDeg(Math.atan2(c.last.clone().cross(to).dot(n), c.last.dot(to)));
        c.last = to;
      } else {
        // The ring is seen from its edge: along it
        const along = n.clone().cross(this.rig.direction).negate(), k = this.picker.pixel(center) * 100;
        const p = this.project(center.toArray()), q = this.project(center.clone().addScaledVector(along.normalize(), k).toArray()), l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        c.angle = ((x - c.sx) * (q.x - p.x) + (y - c.sy) * (q.y - p.y)) / l * 0.6;
      }
      // Whole degrees; multiples of 45 are easy to hit.
      const near = Math.round(c.angle / 45) * 45, a = Math.abs(c.angle - near) < 2.5 ? near : Math.round(c.angle);
      const i = n.toArray().findIndex((v) => Math.abs(v) > 0.5);
      return turnAbout(center, i, a * Math.sign(n.getComponent(i)));
    };
    const carriedBy = (x: number, y: number): Move | null => {
      if (this.mover.turning) return turnedBy(x, y);
      const { axis, point, normal, sx, sy, step } = carried!, from = this.picker.ray(sx, sy), to = this.picker.ray(x, y), by = new THREE.Vector3();
      if (axis >= 0) {
        const n = new THREE.Vector3().setComponent(axis, 1);
        const along = (r: THREE.Ray) => { const w = point.clone().sub(r.origin), b = n.dot(r.direction); return (b * r.direction.dot(w) - n.dot(w)) / (1 - b * b); };
        by.copy(n).multiplyScalar(along(to) - along(from));
      } else {
        const p = to.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point), new THREE.Vector3());
        if (!p) return null;
        by.copy(p).sub(point);
      }
      // Near the horizon the mouse would throw parts away.
      if (!(by.length() < this.rig.height * 10)) return null;
      return by.toArray().map((v) => Number((Math.round(v / step) * step).toFixed(3)) + 0) as Vec3;
    };
    const local = (e: MouseEvent) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
    const pickAt = (x: number, y: number) => {
      if (this.tracing) return null;
      if (!this.pickParts) return this.picker.pick(x, y, this.filter);
      return this.picker.pick(x, y, 'face');
    };

    // Two fingers zoom and shift the view.
    const fingers = new Map<number, readonly [number, number]>();
    const spread = () => {
      const [a, b] = [...fingers.values()];
      return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.max(10, Math.hypot(a[0] - b[0], a[1] - b[1])) };
    };
    const lift = (e: PointerEvent) => fingers.delete(e.pointerId);
    addEventListener('pointerup', lift, { ...o, capture: true });
    addEventListener('pointercancel', lift, { ...o, capture: true });
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') {
        fingers.set(e.pointerId, local(e));
        if (fingers.size > 1) {
          el.setPointerCapture(e.pointerId);
          if (carried?.moved) this.events.drop(true);
          drag = held = carried = null;
          return;
        }
      }
      if (drag || held || moving || carried) return;
      el.setPointerCapture(e.pointerId);
      this.busy = true;
      const [x, y] = local(e);
      const decal = e.button === 0 && !e.shiftKey ? decalAt(x, y) : null;
      if (decal) {
        const center = this.decals.center(this.movable!)!;
        moving = { id: e.pointerId, from: new THREE.Vector3(...decal.pick.point), center, normal: new THREE.Vector3(...decal.pick.normal!) };
        el.style.cursor = 'grabbing';
        this.setHover(null);
        return;
      }
      const grab = e.button === 0 && !e.shiftKey && this.tracing < 2 ? wallAt(x, y) : null;
      if (grab) {
        held = { id: e.pointerId, grab, sx: x, sy: y, offset: grab.wall.offset, moved: false };
        el.style.cursor = 'grabbing';
        this.setHover(null);
        return;
      }
      if (this.movesParts && !this.show && e.button === 0 && !e.shiftKey && (carried = carry(e))) {
        el.style.cursor = 'grabbing';
        return;
      }
      const s = this.picker.surface(this.picker.ray(x, y));
      drag = { id: e.pointerId, button: e.button, x, y, sx: x, sy: y, moved: false, pivot: s?.point ?? this.rig.target.clone() };
      this.setHover(null);
    }, o);
    el.addEventListener('pointermove', (e) => {
      if (fingers.size > 1) {
        if (!fingers.has(e.pointerId) || fingers.size > 2) return;
        const from = spread();
        fingers.set(e.pointerId, local(e));
        const to = spread();
        this.rig.pan((to.x - from.x) / this.height, (to.y - from.y) / this.height);
        this.rig.zoom(from.d / to.d, (to.x - this.width / 2) / this.height, (to.y - this.height / 2) / this.height, this.sphere.radius * 2);
        this.invalidate();
        return;
      }
      if (moving) {
        if (e.pointerId !== moving.id) return;
        const hit = this.picker.pick(...local(e), 'face');
        if (!hit || hit.pick.kind !== 'face' || !hit.pick.normal) return;
        const p = new THREE.Vector3(...hit.pick.point);
        // On the same flat face it keeps the distance to the mouse.
        if (new THREE.Vector3(...hit.pick.normal).dot(moving.normal) > 0.9999) p.add(moving.center).sub(moving.from);
        this.events.decal({ ...hit.pick, point: p.toArray() });
        return;
      }
      if (carried) {
        const [x, y] = local(e);
        if (e.pointerId !== carried.id || (!carried.moved && Math.hypot(x - carried.sx, y - carried.sy) < 4)) return;
        if (!carried.moved) {
          carried.moved = true;
          this.setHover(null);
          this.events.grab(carried.leaf);
        }
        const by = carriedBy(x, y);
        if (by) this.events.move(by);
        return;
      }
      if (held) {
        const [x, y] = local(e);
        if (e.pointerId !== held.id || (!held.moved && Math.hypot(x - held.sx, y - held.sy) < 4)) return;
        held.moved = true;
        this.events.wall({ wall: held.grab.wall, kind: 'move', offset: held.offset + shift(x, y) });
        return;
      }
      if (!drag) {
        if (!pending) requestAnimationFrame(() => {
          const p = pending;
          pending = null;
          if (!p || drag || held || moving || carried || this.show) return;
          const at = local(p), grab = wallAt(...at);
          const axis = grab ? -1 : moverAt(...at), hit = grab || axis >= 0 ? null : pickAt(...at);
          el.style.cursor = grab ? (grab.part === 'head' ? 'pointer' : 'grab') : axis >= 0 ? 'grab' : decalAt(...at) || (hit && this.movesParts) ? 'move' : this.tracing ? 'crosshair' : '';
          if (this.mover.hover(axis)) this.touch();
          if (this.walls.hover(grab?.wall.key ?? '')) this.invalidate();
          this.setHover(hit);
        });
        pending = e;
        return;
      }
      if (e.pointerId !== drag.id) return;
      const [x, y] = local(e), dx = x - drag.x, dy = y - drag.y;
      if (this.tracing > 1 || (!drag.moved && Math.hypot(x - drag.sx, y - drag.sy) < 4)) return;
      drag.moved = true;
      if (drag.button === 0 && !e.shiftKey) this.rig.rotate(dx * 0.0085, dy * 0.0085, drag.pivot, this.room.on ? this.room.up : undefined);
      else this.rig.pan(dx / this.height, dy / this.height);
      drag.x = x;
      drag.y = y;
      this.invalidate();
    }, o);
    const end = (e: PointerEvent) => {
      this.busy = false;
      if (moving && e.pointerId === moving.id) {
        moving = null;
        el.style.cursor = '';
        return;
      }
      if (held && e.pointerId === held.id) {
        const { grab, moved } = held;
        held = null;
        el.style.cursor = '';
        if (moved || e.type === 'pointercancel') return;
        // A click on the model through a wall's rim is meant for the model.
        const hit = grab.part === 'wall' ? pickAt(...local(e)) : null;
        if (hit) this.events.click(hit, e);
        else this.events.wall({ wall: grab.wall, kind: grab.part === 'head' ? 'flip' : 'select', offset: grab.wall.offset });
        return;
      }
      if (carried && e.pointerId === carried.id) {
        const { leaf, moved } = carried;
        carried = null;
        el.style.cursor = '';
        if (moved) this.events.drop(e.type === 'pointercancel');
        else if (leaf && e.type !== 'pointercancel') this.events.click(this.picker.pick(...local(e), 'face'), e);
        return;
      }
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      if (d.moved || e.type === 'pointercancel' || this.show) return;
      if (d.button === 0) this.events.click(pickAt(...local(e)), e);
      if (d.button === 2) this.events.menu(this.picker.pick(...local(e), 'face'), e.clientX, e.clientY);
    };
    el.addEventListener('pointerup', end, o);
    el.addEventListener('pointercancel', end, o);
    el.addEventListener('pointerleave', () => { pending = null; if (!drag) this.setHover(null); }, o);
    el.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.tracing > 1) return;
      const [x, y] = local(e);
      const lines = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      this.rig.zoom(Math.exp(THREE.MathUtils.clamp(lines, -240, 240) * 0.0016), (x - this.width / 2) / this.height, (y - this.height / 2) / this.height, this.sphere.radius * 2);
      this.invalidate();
    }, { ...o, passive: false });
  }

  private setHover(hit: Hit | null) {
    const body = hit && this.pickBodies && hit.pick.kind === 'face' ? hit.leaf.part.bodies.of[hit.pick.index] : -1;
    const key = hit ? (this.pickParts ? keyOf(hit.leaf) : body >= 0 ? `${keyOf(hit.leaf)}/body${body}` : `${keyOf(hit.leaf)}/${hit.pick.kind}${hit.pick.index}${hit.pick.kind === 'point' ? hit.pick.point : ''}`) : '';
    if (key === this.hovered) return;
    this.hovered = key;
    clear(this.hoverGroup);
    let marked = false;
    for (const m of this.models.values()) {
      let changed = false;
      for (const l of m.leaves) {
        const on = this.pickParts && hit?.leaf === l && l.mark !== 2;
        if (on !== (l.mark === 1)) { l.mark = on ? 1 : l.mark === 1 ? 0 : l.mark; changed = true; }
      }
      if (changed) m.refresh();
      marked ||= changed;
    }
    if (marked) this.lightUp();
    if (hit && body >= 0) {
      const m = new THREE.Mesh(hit.leaf.part.excerpt(hit.leaf.part.body(hit.pick.index)), overlayMaterial(this.theme.accent, 0.35, hit.leaf.uncut));
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.matrix.copy(hit.leaf.matrix);
      m.renderOrder = 5;
      this.hoverGroup.add(m);
    } else if (hit && !this.pickParts) this.highlight(this.hoverGroup, hit.pick, this.theme.accent, 0.42);
    this.events.hover(hit);
    this.touch();
  }
}

/** `keep`: geometry that belongs to the parts */
function clear(g: THREE.Group, keep = false) {
  for (const o of [...g.children] as (THREE.Mesh | THREE.Sprite)[]) {
    g.remove(o);
    if (!(o instanceof THREE.Sprite) && !keep) o.geometry?.dispose();
    for (const m of [o.material].flat()) m?.dispose();
  }
}

/** Backs off, goes across and comes close again, at an even pace for the eye (van Wijk and Nuij, 2003). Share of the way and height of the picture at `t` from 0 to 1. */
function flight(from: number, to: number, way: number, t: number): { share: number; height: number } {
  if (way < 0.02 * Math.min(from, to)) return { share: t, height: from * (to / from) ** t };
  const far = 1.25, f = far * far, r = (w: number, sign: number) => { const b = (to * to - from * from + sign * f * f * way * way) / (2 * w * f * way); return Math.asinh(-b); };
  const start = r(from, 1), at = start + (r(to, -1) - start) * t;
  return { share: (from / f / way) * (Math.cosh(start) * Math.tanh(at) - Math.sinh(start)), height: (from * Math.cosh(start)) / Math.cosh(at) };
}

/** Points already chosen, while others are still missing */
const CHOSEN = '#25a244';

let tileTexture: THREE.Texture | null = null;
/** Square with a dark border */
function tile(): THREE.Texture {
  if (tileTexture) return tileTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d')!;
  x.fillStyle = '#111';
  x.fillRect(0, 0, 32, 32);
  x.fillStyle = '#fff';
  x.fillRect(5, 5, 22, 22);
  return (tileTexture = new THREE.CanvasTexture(c));
}

let discTexture: THREE.Texture | null = null;
function disc(): THREE.Texture {
  if (discTexture) return discTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff';
  x.arc(16, 16, 15, 0, Math.PI * 2);
  x.fill();
  return (discTexture = new THREE.CanvasTexture(c));
}

function buildAxes() {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1.35, 1.35, 1.35, -1.35, 0, 10);
  for (const [dir, color, name] of AXES) {
    const d = new THREE.Vector3(...dir), m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).convertLinearToSRGB() });
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.8), m);
    rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
    rod.position.copy(d).multiplyScalar(0.4);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.26, 20), m);
    tip.quaternion.copy(rod.quaternion);
    tip.position.copy(d).multiplyScalar(0.86);
    const label = letter(name, color);
    label.position.copy(d).multiplyScalar(1.17);
    label.scale.setScalar(0.42);
    scene.add(rod, tip, label);
  }
  return { scene, camera };
}
