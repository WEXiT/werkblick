import * as THREE from 'three';
import type { MeshBVH } from 'three-mesh-bvh';
import type { Container, Move, NodeRef, Scene } from '../api';
import { matrixOf } from '../placed';
import { pieces, type Area } from './lasso';
import { prepare } from './bvh';
import { colorOf, isClear, lookNumber } from '../materials';
import { depthMaterial, edgeMaterial, flags, setReal, surfaceMaterial } from './materials';

export type DisplayMode = 'edges' | 'shaded' | 'wire' | 'xray' | 'real';

/** Geometry of one part; views into the downloaded buffer. */
export class Part {
  private tree: MeshBVH | null = null;
  private asked = false;
  geometryCache: THREE.BufferGeometry | null = null;
  readonly box = new THREE.Box3();

  constructor(
    readonly origin: THREE.Vector3,
    readonly positions: Float32Array,
    readonly normals: Int16Array,
    readonly indices: Uint32Array,
    readonly faceStart: Uint32Array,
    readonly faceColors: Uint8Array,
    readonly edgePoints: Float32Array,
    readonly edgeStart: Uint32Array,
    readonly faceEdgeStart: Uint32Array,
    readonly faceEdges: Uint32Array,
    readonly vertices: Float32Array,
  ) {
    this.box.setFromArray(positions as unknown as number[]);
    for (let i = 0; i < edgePoints.length; i += 3) this.box.expandByPoint(new THREE.Vector3().fromArray(edgePoints, i));
  }

  get geometry(): THREE.BufferGeometry {
    if (this.geometryCache) return this.geometryCache;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.normals, 4, true));
    g.setAttribute('faceColor', new THREE.BufferAttribute(this.vertexColors(), 4, true));
    g.setIndex(new THREE.BufferAttribute(this.indices, 1));
    return (this.geometryCache = g);
  }

  /** Built on first use; large parts have none until it is ready. */
  get bvh(): MeshBVH | null {
    if (!this.asked && this.indices.length) {
      this.asked = true;
      prepare(this.geometry, (b) => { this.tree = b; });
    }
    return this.tree;
  }

  vertexColors(): Uint8Array {
    const out = new Uint8Array((this.positions.length / 3) * 4);
    if (!this.faceColors.length) return out;
    for (let f = 0; f + 1 < this.faceStart.length; f++) {
      const c = this.faceColors.subarray(f * 4, f * 4 + 4);
      if (c[3]) for (let i = this.faceStart[f] * 3; i < this.faceStart[f + 1] * 3; i++) out.set(c, this.indices[i] * 4);
    }
    return out;
  }

  /** From a mesh: the points along its curves are corners of the file, not of the display only. */
  meshed = false;
  private caught: Float32Array | null = null;
  /** Points that can be caught for measuring */
  get snaps(): Float32Array {
    if (!this.meshed) return this.vertices;
    if (!this.caught) {
      this.caught = new Float32Array(this.vertices.length + this.edgePoints.length);
      this.caught.set(this.vertices);
      this.caught.set(this.edgePoints, this.vertices.length);
    }
    return this.caught;
  }
  /** Room around each of them: the way to its neighbours along a curve, for corners the longest edge that ends there. */
  gaps(): Float32Array {
    const out = new Float32Array(this.snaps.length / 3), { edgePoints: p, edgeStart: s, vertices: v } = this, first = v.length / 3;
    const grid = Math.max(this.box.getSize(new THREE.Vector3()).length(), 1e-6) * 1e-5, key = (a: Float32Array, i: number) => `${Math.round(a[i * 3] / grid)},${Math.round(a[i * 3 + 1] / grid)},${Math.round(a[i * 3 + 2] / grid)}`;
    const corners = new Map<string, number>();
    for (let e = 0; e + 1 < s.length; e++) {
      let all = 0;
      for (let i = s[e]; i + 1 < s[e + 1]; i++) {
        const l = Math.hypot(p[i * 3] - p[i * 3 + 3], p[i * 3 + 1] - p[i * 3 + 4], p[i * 3 + 2] - p[i * 3 + 5]);
        all += l;
        if (this.meshed) { out[first + i] = l; out[first + i + 1] = l; }
      }
      for (const i of [s[e], s[e + 1] - 1]) corners.set(key(p, i), Math.max(corners.get(key(p, i)) ?? 0, all));
    }
    for (let i = 0; i < first; i++) out[i] = corners.get(key(v, i)) ?? 0;
    return out;
  }

  private axis = -1;
  /** The axis most of the surface runs along (0 to 2): shafts have their lines lengthwise, and so do bars. */
  get grain(): number {
    if (this.axis >= 0) return this.axis;
    const sum = [0, 0, 0], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), triangles = this.indices.length / 3;
    for (let t = 0, step = Math.max(1, Math.floor(triangles / 4000)); t < triangles; t += step) {
      const at = (v: THREE.Vector3, k: number) => v.fromArray(this.positions, this.indices[t * 3 + k] * 3);
      at(c, 2);
      at(a, 0).sub(c).cross(at(b, 1).sub(c));
      for (let i = 0; i < 3; i++) sum[i] += Math.abs(a.getComponent(i));
    }
    const size = this.box.getSize(new THREE.Vector3()).toArray(), least = Math.min(...sum) + 0.04 * (sum[0] + sum[1] + sum[2]);
    return (this.axis = [0, 1, 2].filter((i) => sum[i] <= least).sort((i, k) => size[k] - size[i])[0] ?? 0);
  }

  edgeSegments(): Float32Array {
    let n = 0;
    for (let e = 0; e + 1 < this.edgeStart.length; e++) n += Math.max(0, this.edgeStart[e + 1] - this.edgeStart[e] - 1);
    const out = new Float32Array(n * 6);
    let at = 0;
    for (let e = 0; e + 1 < this.edgeStart.length; e++)
      for (let i = this.edgeStart[e]; i + 1 < this.edgeStart[e + 1]; i++, at += 6)
        out.set(this.edgePoints.subarray(i * 3, i * 3 + 6), at);
    return out;
  }

  private bodyOf: { of: Int32Array; count: number } | null = null;
  /** Which connected body each face belongs to: a file may hold several in one part. */
  get bodies(): { of: Int32Array; count: number } {
    if (this.bodyOf) return this.bodyOf;
    const n = this.faceStart.length - 1, of = new Int32Array(n).map((_, i) => i);
    const root = (f: number) => { while (of[f] !== f) f = of[f] = of[of[f]]; return f; };
    const join = (a: number, b: number) => { a = root(a); b = root(b); if (a !== b) of[Math.max(a, b)] = Math.min(a, b); };
    // Faces touch where they share an edge or a corner; the corners are found by a hash of their position.
    const owner = new Int32Array(this.edgeStart.length).fill(-1);
    for (let f = 0; f < n; f++) for (let k = this.faceEdgeStart[f]; k < this.faceEdgeStart[f + 1]; k++) {
      const e = this.faceEdges[k];
      if (owner[e] < 0) owner[e] = f; else join(owner[e], f);
    }
    const p = this.positions, total = p.length / 3;
    const mask = 2 ** Math.ceil(Math.log2(Math.max(2, total * 2))) - 1, slots = new Int32Array(mask + 1).fill(-1), first = new Int32Array(total);
    const bits = new Int32Array(p.buffer, p.byteOffset, p.length), seen = new Uint8Array(total);
    for (let f = 0; f < n; f++) for (let i = this.faceStart[f] * 3; i < this.faceStart[f + 1] * 3; i++) {
      const v = this.indices[i];
      if (seen[v]) { join(first[v], f); continue; }
      seen[v] = 1;
      first[v] = f;
      let h = Math.imul(bits[v * 3], 73856093) ^ Math.imul(bits[v * 3 + 1], 19349663) ^ Math.imul(bits[v * 3 + 2], 83492791);
      for (h = (h ^ (h >>> 15)) & mask; ; h = (h + 1) & mask) {
        const w = slots[h];
        if (w < 0) { slots[h] = v; break; }
        if (p[w * 3] === p[v * 3] && p[w * 3 + 1] === p[v * 3 + 1] && p[w * 3 + 2] === p[v * 3 + 2]) { join(first[w], f); break; }
      }
    }
    let count = 0;
    for (let f = 0; f < n; f++) if ((of[f] = root(f)) === f) count++;
    return (this.bodyOf = { of, count });
  }

  /** All faces of the body that `face` belongs to. */
  body(face: number): number[] {
    const { of } = this.bodies, out: number[] = [];
    for (let f = 0; f < of.length; f++) if (of[f] === of[face]) out.push(f);
    return out;
  }

  /** The surface of some faces only, sharing the corners of the whole. */
  excerpt(faces: number[]): THREE.BufferGeometry {
    const pieces = faces.map((f) => this.indices.subarray(this.faceStart[f] * 3, this.faceStart[f + 1] * 3));
    const index = new Uint32Array(pieces.reduce((a, p) => a + p.length, 0));
    let o = 0;
    for (const p of pieces) { index.set(p, o); o += p.length; }
    const g = new THREE.BufferGeometry(), all = this.geometry;
    return g.setAttribute('position', all.getAttribute('position')).setAttribute('normal', all.getAttribute('normal')).setIndex(new THREE.BufferAttribute(index, 1));
  }

  faceOfTriangle(t: number): number {
    let lo = 0, hi = this.faceStart.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.faceStart[mid] <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
  }
}

export interface Leaf {
  doc: string; node: number; part: Part; instance: number;
  matrix: THREE.Matrix4; inverse: THREE.Matrix4; box: THREE.Box3;
  /** Where the user has moved it to, seen from its place in the file */
  move: Move | null;
  /** Matrix and box as in the file */
  home: THREE.Matrix4; homeBox: THREE.Box3;
  color: THREE.Color; opacity: number;
  /** Colour from the file; `painted` if the user chose another one. */
  original: THREE.Color;
  /** Material in the realistic view, and the colour there */
  look: number; covers: boolean;
  /** Shown whole beside a section */
  uncut: boolean;
  hidden: boolean; mark: number;
  /** Separate meshes, only while the leaf is drawn transparently. */
  ghost: { mesh: THREE.Mesh; edges: THREE.LineSegments } | null;
  /** Faces with a colour of their own, one mesh for each colour */
  tinted: { from: unknown[]; meshes: Tint[] } | null;
}
interface Tint { mesh: THREE.Mesh; color: THREE.Color; look: number }

/** Colours and materials the user has chosen for a part and for single faces of it. */
export interface Finish { paint?: string; material?: string; faces?: ReadonlyMap<number, string>; faceMaterials?: ReadonlyMap<number, string>; areas?: readonly Area[] }
const srgb = (c: string) => new THREE.Color(c).convertLinearToSRGB();

/** Box around a part at its place; the box of a turned box would be too large. */
export function around(part: Part, m: THREE.Matrix4): THREE.Box3 {
  const e = m.elements;
  if ([0, 4, 8].every((c) => [0, 1, 2].filter((r) => Math.abs(e[c + r]) > 1e-9).length <= 1)) return part.box.clone().applyMatrix4(m);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of [part.positions, part.edgePoints]) for (let i = 0; i < p.length; i += 3) for (let r = 0; r < 3; r++) {
    const v = e[r] * p[i] + e[4 + r] * p[i + 1] + e[8 + r] * p[i + 2] + e[12 + r];
    if (v < lo[r]) lo[r] = v;
    if (v > hi[r]) hi[r] = v;
  }
  return new THREE.Box3(new THREE.Vector3(...lo), new THREE.Vector3(...hi));
}

export const keyOf = (r: NodeRef) => `${r.doc}:${r.node}`;
const DEFAULT = [0.66, 0.7, 0.73, 1] as const;
const GHOST = 0.28;

export class Model {
  readonly group = new THREE.Group();
  readonly leaves: Leaf[] = [];
  readonly byNode = new Map<number, Leaf>();
  private readonly faces: THREE.BatchedMesh | null = null;
  private readonly lines: THREE.BatchedMesh | null = null;
  private readonly state: Float32Array;
  private readonly texture: THREE.DataTexture;
  private readonly depth: THREE.ShaderMaterial;
  private mode: DisplayMode = 'edges';

  constructor(readonly doc: string, readonly scene: Scene, data: Container) {
    const parts = readParts(data);
    for (const p of parts) p.meshed = !scene.exact;
    const world: THREE.Matrix4[] = [];
    scene.nodes.forEach((n, i) => {
      const t = n.transform;
      const local = new THREE.Matrix4().set(
        t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7], t[8], t[9], t[10], t[11], 0, 0, 0, 1);
      world.push(n.parent === null ? local : world[n.parent].clone().multiply(local));
      if (n.part === null) return;
      const part = parts[n.part];
      const matrix = world[i].clone().multiply(new THREE.Matrix4().makeTranslation(part.origin));
      const c = inherited(scene, i) ?? DEFAULT;
      this.leaves.push({
        doc, node: i, part, instance: -1, move: null, home: matrix.clone(), homeBox: around(part, matrix), matrix, inverse: matrix.clone().invert(),
        box: around(part, matrix), color: new THREE.Color(c[0], c[1], c[2]), original: new THREE.Color(c[0], c[1], c[2]), look: 0, covers: false, uncut: false, opacity: c[3],
        hidden: false, mark: 0, ghost: null, tinted: null,
      });
    });
    this.leaves.forEach((l) => this.byNode.set(l.node, l));

    const side = Math.max(1, Math.ceil(Math.sqrt(this.leaves.length)));
    this.state = new Float32Array(side * side * 4);
    this.texture = new THREE.DataTexture(this.state, side, side, THREE.RGBAFormat, THREE.FloatType);

    this.depth = depthMaterial(this.texture);

    const used = [...new Set(this.leaves.map((l) => l.part))];
    const solid = used.filter((p) => p.indices.length);
    const segments = new Map(used.map((p) => [p, p.edgeSegments()] as const));
    if (solid.length) {
      const sum = (f: (p: Part) => number) => solid.reduce((a, p) => a + f(p), 0);
      this.faces = new THREE.BatchedMesh(this.leaves.length, sum((p) => p.positions.length / 3), sum((p) => p.indices.length), surfaceMaterial(this.texture));
      this.fill(this.faces, solid, (p) => p.geometry);
      this.group.add(this.faces);
    }
    const wired = used.filter((p) => segments.get(p)!.length);
    if (wired.length) {
      const total = wired.reduce((a, p) => a + segments.get(p)!.length / 3, 0);
      const b = new THREE.BatchedMesh(this.leaves.length, total, 0, edgeMaterial(this.texture));
      // Draw the batch as line segments: the renderer selects the primitive by
      // these flags while batching itself is independent of it.
      Object.assign(b, { isMesh: false, isLine: true, isLineSegments: true });
      this.fill(b, wired, (p) => new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(segments.get(p)!, 3)));
      this.lines = b;
      this.group.add(b);
    }
    this.refresh();
    // Large parts take a moment: begin before the mouse gets there.
    solid.filter((p) => p.indices.length > 180_000).forEach((p) => p.bvh);
  }

  private fill(batch: THREE.BatchedMesh, parts: Part[], geometry: (p: Part) => THREE.BufferGeometry) {
    batch.sortObjects = false;
    batch.frustumCulled = false;
    batch.matrixAutoUpdate = false;
    const ids = new Map(parts.map((p) => [p, batch.addGeometry(geometry(p))] as const));
    for (const l of this.leaves) {
      const g = ids.get(l.part);
      // Keep instance ids of both batches aligned with the state texture.
      const i = batch.addInstance(g ?? 0);
      batch.setMatrixAt(i, l.matrix);
      if (g === undefined) batch.setVisibleAt(i, false);
      l.instance = i;
    }
  }

  setMode(mode: DisplayMode) {
    this.mode = mode;
    if (this.lines) (this.lines.material as THREE.ShaderMaterial).uniforms.uTint.value = mode === 'wire' ? 0.6 : 0;
    if (this.faces) setReal(this.faces.material as THREE.ShaderMaterial, mode === 'real');
    this.refresh();
  }

  /** Moves a part away from its place in the file. `live`: a rough box will do. */
  place(l: Leaf, move: Move | null, live: boolean) {
    l.move = move;
    l.matrix.copy(l.home);
    if (move) l.matrix.premultiply(matrixOf(move));
    l.inverse.copy(l.matrix).invert();
    l.box.copy(live ? l.part.box.clone().applyMatrix4(l.matrix) : around(l.part, l.matrix));
    for (const b of [this.faces, this.lines]) b?.setMatrixAt(l.instance, l.matrix);
    for (const o of [l.ghost?.mesh, l.ghost?.edges, ...(l.tinted?.meshes.map((t) => t.mesh) ?? [])]) o?.matrix.copy(l.matrix);
  }

  /** Pushes visibility, colour and highlighting of all leaves to the GPU. */
  refresh() {
    const real = this.mode === 'real';
    for (const l of this.leaves) {
      const { color } = l, grain = real && l.look ? l.part.grain : 0;
      const mark = flags(l.mark, l.covers, l.uncut, real ? l.look : 0, grain);
      const ghosted = !l.hidden && this.mode !== 'wire' && (l.opacity < 0.99 || this.mode === 'xray' || isClear(l.look));
      const solid = !l.hidden && !ghosted;
      if (l.part.indices.length) this.faces?.setVisibleAt(l.instance, solid && this.mode !== 'wire');
      if (l.part.edgePoints.length) this.lines?.setVisibleAt(l.instance, solid && ((this.mode !== 'shaded' && !real) || !l.part.indices.length));
      this.state.set([color.r, color.g, color.b, mark], l.instance * 4);
      if (ghosted !== !!l.ghost) ghosted ? this.addGhost(l) : this.removeGhost(l);
      if (l.ghost) {
        for (const o of [l.ghost.mesh, l.ghost.edges]) (o.material as THREE.ShaderMaterial).uniforms.uOwn.value.set(color.r, color.g, color.b, mark);
        setReal(l.ghost.mesh.material as THREE.ShaderMaterial, real);
        (l.ghost.mesh.material as THREE.ShaderMaterial).uniforms.uOpacity.value = l.opacity < 0.99 ? l.opacity : GHOST;
        l.ghost.edges.visible = this.mode !== 'shaded' && !real;
      }
      for (const { mesh, color, look } of l.tinted?.meshes ?? []) {
        const m = mesh.material as THREE.ShaderMaterial;
        mesh.visible = !l.hidden && this.mode !== 'wire';
        m.uniforms.uOwn.value.set(color.r, color.g, color.b, flags(l.mark, true, l.uncut, real ? look : 0, grain));
        setReal(m, real);
        m.uniforms.uOpacity.value = !ghosted ? 1 : l.opacity < 0.99 ? l.opacity : GHOST;
        m.transparent = ghosted;
        m.depthWrite = !ghosted;
      }
    }
    this.texture.needsUpdate = true;
  }

  /** Gives a part and single faces of it their colours and materials; shown with the next `refresh`. */
  finish(l: Leaf, { paint, material, faces, faceMaterials, areas }: Finish) {
    const own = colorOf(material) ?? paint;
    l.look = lookNumber(material);
    l.color.copy(own ? srgb(own) : l.original);
    l.covers = !!own;
    const from = [faces, faceMaterials, paint, material, areas], plain = !faces?.size && !faceMaterials?.size && !areas?.length;
    if (l.tinted ? l.tinted.from.length === from.length && l.tinted.from.every((v, i) => v === from[i]) : plain) return;
    for (const { mesh } of l.tinted?.meshes ?? []) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    l.tinted = null;
    if (plain) return;
    const groups = new Map<string, { list: number[]; color: THREE.Color; look: number }>();
    for (const f of new Set([...(faces?.keys() ?? []), ...(faceMaterials?.keys() ?? [])])) {
      const m = faceMaterials?.get(f) ?? material, c = colorOf(m) ?? faces?.get(f) ?? paint ?? this.fileColor(l, f), key = `${c} ${m}`;
      const g = groups.get(key);
      if (g) g.list.push(f); else groups.set(key, { list: [f], color: srgb(c), look: lookNumber(m) });
    }
    const tint = (geometry: THREE.BufferGeometry, list: number[], color: THREE.Color, look: number, step: number): Tint => {
      const m = surfaceMaterial(null);
      // Just before the surface they cover
      m.polygonOffsetFactor = m.polygonOffsetUnits = step;
      const mesh = new THREE.Mesh(geometry, m);
      mesh.userData.faces = new Set(list);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(l.matrix);
      this.group.add(mesh);
      return { mesh, color, look };
    };
    const meshes = [...groups.values()].map(({ list, color, look }) => tint(l.part.excerpt(list), list, color, look, 2));
    for (const a of areas ?? []) {
      // They have the material of the face below them.
      const looks = new Map<number, number[]>();
      for (let i = 0, last = -1, face = 0; i < a.of.length; i++) {
        if (a.of[i] !== last) face = l.part.faceOfTriangle((last = a.of[i]));
        const m = faceMaterials?.get(face) ?? material, look = lookNumber(m), list = looks.get(look);
        if (!a.over && colorOf(m)) continue;
        if (list) list.push(i); else looks.set(look, [i]);
      }
      for (const [look, list] of looks) meshes.push(tint(pieces(l.part, a, list), [], srgb(a.color), look, 1));
    }
    l.tinted = { from, meshes };
  }

  /** Colour of a face in the file */
  fileColor(l: Leaf, face: number): string {
    const c = l.part.faceColors.subarray(face * 4, face * 4 + 4);
    const rgb = c[3] ? [c[0], c[1], c[2]] : l.original.toArray().map((v) => Math.round(v * 255));
    return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }

  /** Material and colour of a face as currently shown, for what is laid over it */
  faceState(l: Leaf, face: number, target: THREE.Vector4) {
    const real = this.mode === 'real', m = l.tinted?.meshes.find((t) => (t.mesh.userData.faces as Set<number>).has(face));
    const color = m?.color ?? l.color, look = m?.look ?? l.look;
    target.set(color.r, color.g, color.b, flags(0, !!m || l.covers, l.uncut, real ? look : 0, real && look ? l.part.grain : 0));
  }

  /** Leaves only the depth of the solid parts to be drawn, until called with `false`. */
  onlyDepth(on: boolean, clear = false) {
    // Clear parts cast a shadow in some of the drawings only: a pale one.
    if (clear) for (const l of this.leaves) if (l.ghost && isClear(l.look) && l.part.indices.length) this.faces?.setVisibleAt(l.instance, on);
    for (const o of this.group.children) if (o !== this.faces) {
      if (on) { o.userData.shown = o.visible; o.visible = false; } else o.visible = o.userData.shown;
    }
    if (!this.faces) return;
    if (on) { this.surface = this.faces.material as THREE.Material; this.faces.material = this.depth; } else this.faces.material = this.surface!;
  }
  private surface: THREE.Material | null = null;

  private addGhost(l: Leaf) {
    const mesh = new THREE.Mesh(l.part.geometry, surfaceMaterial(null, { opacity: GHOST }));
    const edges = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(l.part.edgeSegments(), 3)), edgeMaterial(null, 0.55));
    for (const o of [mesh, edges]) {
      o.matrixAutoUpdate = false;
      o.matrix.copy(l.matrix);
      this.group.add(o);
    }
    l.ghost = { mesh, edges };
  }

  private removeGhost(l: Leaf) {
    if (!l.ghost) return;
    this.group.remove(l.ghost.mesh, l.ghost.edges);
    (l.ghost.mesh.material as THREE.Material).dispose();
    (l.ghost.edges.material as THREE.Material).dispose();
    l.ghost.edges.geometry.dispose();
    l.ghost = null;
  }

  dispose() {
    for (const l of this.leaves) {
      this.removeGhost(l);
      this.finish(l, {});
      l.part.geometryCache?.dispose();
    }
    for (const b of [this.faces, this.lines]) {
      (b?.material as THREE.Material | undefined)?.dispose();
      b?.dispose();
    }
    this.depth.dispose();
    this.texture.dispose();
  }
}

function inherited(scene: Scene, node: number) {
  for (let n: number | null = node; n !== null; n = scene.nodes[n].parent) if (scene.nodes[n].color) return scene.nodes[n].color;
  return null;
}

function readParts(data: Container): Part[] {
  const table = data.get<Uint32Array>('table');
  const origins = data.get<Float64Array>('origins');
  const names = data.meta.columns as string[];
  const blobs = names.map((n) => data.get(n));
  return Array.from({ length: data.meta.parts }, (_, i) => {
    const v = blobs.map((b, c) => b.subarray(table[i * names.length + c], table[(i + 1) * names.length + c]));
    return new Part(new THREE.Vector3().fromArray(origins, i * 3), ...(v as unknown as ConstructorParameters<typeof Part> extends [unknown, ...infer R] ? R : never));
  });
}
